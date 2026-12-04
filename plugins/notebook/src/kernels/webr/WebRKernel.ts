import type {
  KernelPlugin,
  KernelConfig,
  KernelOutput,
  KernelStatus,
  WebRKernelConfig,
} from '../types'
import { KernelConnectionError } from '../types'
import strategusSpecBuilderSource from './StrategusSpecBuilder.R?raw'

/**
 * Pull the message text out of an R condition (webR proxy) returned by
 * captureR for message()/warning(). Returns null if it can't be extracted.
 */
async function extractConditionMessage(data: unknown): Promise<string | null> {
  try {
    const cond = data as { get?: (prop: string) => Promise<{ toJs?: () => Promise<unknown> }> }
    if (typeof cond?.get !== 'function') return null
    const msg = await cond.get('message')
    const js = (await msg.toJs?.()) as { values?: unknown[] } | undefined
    const first = js?.values?.[0]
    return typeof first === 'string' ? first : null
  } catch {
    return null
  }
}

/**
 * webR's captureR() returns plot images as `ImageBitmap` objects (its type says string[]).
 * Interpolating one into a `data:image/png;base64,...` URL gives "[object ImageBitmap]" and a
 * broken image, so draw it to a canvas and encode a real PNG. Strings (older webR builds that
 * return base64 already) pass through unchanged.
 */
async function imageToPngBase64(image: unknown): Promise<string> {
  if (typeof image === 'string') return image
  const bitmap = image as ImageBitmap
  let blob: Blob
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    blob = await canvas.convertToBlob({ type: 'image/png' })
  } else {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png')
    )
  }
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

export class WebRKernel implements KernelPlugin {
  readonly id = 'webr'
  readonly name = 'R (WebR)'
  readonly languages: ReadonlyArray<'python' | 'r'> = ['r']

  private _status: KernelStatus = 'disconnected'
  private statusCallbacks: Set<(status: KernelStatus) => void> = new Set()
  protected webR: unknown = null
  private config: WebRKernelConfig | null = null
  private executionCount = 0
  private executionAborted = false

  get status(): KernelStatus {
    return this._status
  }

  private setStatus(status: KernelStatus) {
    this._status = status
    this.statusCallbacks.forEach((cb) => cb(status))
  }

  async connect(config: KernelConfig): Promise<void> {
    if (config.type !== 'webr') {
      throw new KernelConnectionError('Invalid config type for WebRKernel')
    }

    this.config = config
    this.setStatus('connecting')

    try {
      const { WebR } = await import('webr')

      this.webR = new WebR()

      await (this.webR as { init: () => Promise<void> }).init()

      // Set R environment variables (e.g. TREX__ENDPOINT_URL, TREX__AUTHORIZATION_TOKEN)
      if (config.envVars && Object.keys(config.envVars).length > 0) {
        try {
          const envEntries = Object.entries(config.envVars)
            .map(
              ([key, value]) =>
                `Sys.setenv("${key}" = "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}")`
            )
            .join('\n')
          await (
            this.webR as {
              evalRVoid: (code: string) => Promise<void>
            }
          ).evalRVoid(envEntries)
        } catch (e) {
          console.warn('Failed to set R environment variables:', e)
        }
      }

      if (config.preloadPackages && config.preloadPackages.length > 0) {
        for (const pkg of config.preloadPackages) {
          try {
            await (
              this.webR as {
                evalRVoid: (code: string) => Promise<void>
              }
            ).evalRVoid(`webr::install("${pkg}")`)
          } catch (e) {
            console.warn(`Failed to install ${pkg}:`, e)
          }
        }
      }

      // Autoload Strategus spec builder library
      try {
        // Install dependencies (checkmate for StrategusSpecBuilder.R)
        await (
          this.webR as {
            evalRVoid: (code: string) => Promise<void>
          }
        ).evalRVoid(`webr::install("checkmate")`)
        // Source the spec builder functions into the global environment
        await (
          this.webR as {
            evalRVoid: (code: string) => Promise<void>
          }
        ).evalRVoid(strategusSpecBuilderSource)
        // Shim library() so library(Strategus) succeeds without a real installed package.
        // The functions are already in the global env from sourcing above.
        await (
          this.webR as {
            evalRVoid: (code: string) => Promise<void>
          }
        ).evalRVoid(`
local({
  shimmed <- c("Strategus", "CohortMethod", "FeatureExtraction", "Cyclops", "CohortSurvival", "SelfControlledCaseSeries", "PatientLevelPrediction", "EvidenceSynthesis", "CohortIncidence", "Characterization")
  base_env <- as.environment("package:base")

  # Shim library()
  orig_library <- base::library
  library_shim <- function(package, ...) {
    dots <- list(...)
    char_only <- isTRUE(dots[["character.only"]])
    dots[["character.only"]] <- NULL
    if (char_only) {
      pkg <- package
    } else {
      pkg <- tryCatch(as.character(substitute(package)), error = function(e) "")
    }
    if (pkg %in% shimmed) {
      return(invisible(pkg))
    }
    tryCatch(
      do.call(orig_library, c(list(package = pkg, character.only = TRUE), dots)),
      error = function(e) {
        message(paste0("Installing ", pkg, "..."))
        webr::install(pkg)
        do.call(orig_library, c(list(package = pkg, character.only = TRUE), dots))
      }
    )
  }
  unlockBinding("library", base_env)
  assign("library", library_shim, envir = base_env)
  lockBinding("library", base_env)

  # Shim require()
  orig_require <- base::require
  require_shim <- function(package, ...) {
    dots <- list(...)
    char_only <- isTRUE(dots[["character.only"]])
    dots[["character.only"]] <- NULL
    if (char_only) {
      pkg <- package
    } else {
      pkg <- tryCatch(as.character(substitute(package)), error = function(e) "")
    }
    if (pkg %in% shimmed) {
      return(invisible(TRUE))
    }
    do.call(orig_require, c(list(package = pkg, character.only = TRUE), dots))
  }
  unlockBinding("require", base_env)
  assign("require", require_shim, envir = base_env)
  lockBinding("require", base_env)

  # Shim :: so Strategus::fn resolves from .GlobalEnv
  # (avoids loadNamespace which requires a real installed package)
  dcolon_shim <- function(pkg, name) {
    pkg_str <- as.character(substitute(pkg))
    name_str <- as.character(substitute(name))
    if (pkg_str %in% shimmed) {
      # Check for package-specific override first (e.g. .sccs_createCreateStudyPopulationArgs)
      pkg_specific <- paste0(".", pkg_str, "_", name_str)
      if (exists(pkg_specific, envir = .GlobalEnv)) {
        return(get(pkg_specific, envir = .GlobalEnv))
      }
      if (exists(name_str, envir = .GlobalEnv)) {
        return(get(name_str, envir = .GlobalEnv))
      }
    }
    getExportedValue(asNamespace(pkg_str), name_str)
  }
  unlockBinding("::", base_env)
  assign("::", dcolon_shim, envir = base_env)
  lockBinding("::", base_env)

  # Shim ::: similarly
  tcolon_shim <- function(pkg, name) {
    pkg_str <- as.character(substitute(pkg))
    name_str <- as.character(substitute(name))
    if (pkg_str %in% shimmed) {
      pkg_specific <- paste0(".", pkg_str, "_", name_str)
      if (exists(pkg_specific, envir = .GlobalEnv)) {
        return(get(pkg_specific, envir = .GlobalEnv))
      }
      if (exists(name_str, envir = .GlobalEnv)) {
        return(get(name_str, envir = .GlobalEnv))
      }
    }
    get(name_str, envir = asNamespace(pkg_str))
  }
  unlockBinding(":::", base_env)
  assign(":::", tcolon_shim, envir = base_env)
  lockBinding(":::", base_env)
})
`)
      } catch (e) {
        console.warn('Failed to load Strategus spec builder:', e)
      }

      this.setStatus('idle')
    } catch (error) {
      this.setStatus('error')
      throw new KernelConnectionError(
        error instanceof Error ? error.message : 'Failed to initialize WebR',
        error instanceof Error ? error : undefined
      )
    }
  }

  async disconnect(): Promise<void> {
    if (this.webR) {
      try {
        await (this.webR as { close: () => Promise<void> }).close()
      } catch {
        // ignore
      }
      this.webR = null
    }
    this.setStatus('disconnected')
  }

  async *execute(code: string, language: 'python' | 'r'): AsyncIterable<KernelOutput> {
    if (language !== 'r') {
      throw new Error('WebRKernel only supports R')
    }

    if (!this.webR || this._status === 'disconnected') {
      throw new Error('Kernel is not connected')
    }

    this.executionCount++
    const execCount = this.executionCount
    this.executionAborted = false
    this.setStatus('busy')

    try {
      const webR = this.webR as {
        evalR: (code: string) => Promise<unknown>
        evalRVoid: (code: string) => Promise<void>
        Shelter: new () => Promise<{
          captureR: (
            code: string,
            options?: { env?: unknown }
          ) => Promise<{
            output: Array<{ type: string; data: string }>
            images: unknown[] // ImageBitmap in practice, see imageToPngBase64
            result: unknown
          }>
          purge: () => void
        }>
      }

      // Pre-install packages referenced by library()/require() calls so that
      // installation happens outside captureR(). This prevents long package
      // downloads (e.g. dplyr with ~15 deps) from running inside captureR()
      // where a timeout would corrupt the Shelter state.
      const libraryPattern = /(?:library|require)\s*\(\s*(?:["']([^"']+)["']|(\w+))/g
      let match
      while ((match = libraryPattern.exec(code)) !== null) {
        const pkg = match[1] || match[2]
        if (pkg) {
          try {
            await webR.evalRVoid(
              `if (!requireNamespace("${pkg}", quietly = TRUE)) webr::install("${pkg}")`
            )
          } catch {
            // Let captureR handle the error naturally
          }
          if (this.executionAborted) return
        }
      }

      if (this.executionAborted) return

      // Shelter provides safe R evaluation with automatic cleanup
      const Shelter = await new webR.Shelter()

      try {
        const result = await Shelter.captureR(code)

        if (this.executionAborted) return

        for (const output of result.output) {
          let text: string
          let streamName: 'stdout' | 'stderr' = output.type === 'stderr' ? 'stderr' : 'stdout'
          const conditionText =
            output.type === 'message' || output.type === 'warning'
              ? await extractConditionMessage(output.data)
              : null
          if (conditionText != null) {
            // R message()/warning() conditions arrive as condition objects, not strings
            streamName = 'stderr'
            text =
              output.type === 'warning'
                ? `Warning message:\n${conditionText.replace(/\n?$/, '\n')}`
                : conditionText
          } else if (typeof output.data === 'string') {
            text = output.data
          } else if (output.data == null) {
            text = ''
          } else {
            // WebR proxy object — try toJs() then fall back to JSON
            try {
              const proxy = output.data as Record<string, unknown>
              if (typeof proxy.toJs === 'function') {
                const js = await (proxy.toJs as () => Promise<unknown>)()
                text = typeof js === 'string' ? js : JSON.stringify(js) ?? ''
              } else {
                text = JSON.stringify(output.data) ?? ''
              }
            } catch {
              text = ''
            }
          }
          yield {
            type: 'stream',
            name: streamName,
            text,
          } as KernelOutput
        }

        for (const imageData of result.images) {
          const img = await imageToPngBase64(imageData)
          yield {
            type: 'display_data',
            data: {
              'image/png': img,
            },
          } as KernelOutput
        }

        if (result.result !== null && result.result !== undefined) {
          try {
            const proxy = result.result as Record<string, unknown>
            let resultStr: string
            // WebR proxy objects may have toJs/toArray; plain objects may have {values}
            if (typeof proxy.toArray === 'function') {
              const arr = await (proxy.toArray as () => Promise<unknown[]>)()
              resultStr = arr.map(String).join('\n')
            } else if (typeof proxy.toJs === 'function') {
              const jsVal = await (proxy.toJs as () => Promise<unknown>)()
              if (jsVal && typeof jsVal === 'object' && 'values' in jsVal) {
                const vals = (jsVal as { values: unknown }).values
                resultStr = Array.isArray(vals) ? vals.map(String).join('\n') : String(vals)
              } else if (Array.isArray(jsVal)) {
                resultStr = jsVal.map(String).join('\n')
              } else {
                resultStr = String(jsVal)
              }
            } else {
              resultStr = String(proxy)
            }
            if (resultStr && resultStr !== '[object Object]' && resultStr !== 'undefined') {
              yield {
                type: 'execute_result',
                executionCount: execCount,
                data: {
                  'text/plain': resultStr,
                },
              } as KernelOutput
            }
          } catch {
            // proxy can't be converted
          }
        }
      } finally {
        try {
          Shelter.purge()
        } catch {
          // Shelter may be invalid if WebR was destroyed by interrupt
        }
      }

      if (!this.executionAborted) {
        this.setStatus('idle')
      }
    } catch (error) {
      if (this.executionAborted) return

      const errorMessage = error instanceof Error ? error.message : String(error)
      const traceback = error instanceof Error && error.stack ? error.stack.split('\n') : []

      yield {
        type: 'error',
        ename: error instanceof Error ? error.constructor.name : 'Error',
        evalue: errorMessage,
        traceback,
      } as KernelOutput

      this.setStatus('idle')
    }
  }

  async interrupt(): Promise<void> {
    this.executionAborted = true

    if (this.webR) {
      try {
        await (this.webR as { interrupt: () => void }).interrupt()
        this.setStatus('idle')
      } catch {
        // Interrupt failed, recreate the kernel
        // connect() will set status to 'idle' on success
        await this.disconnect()
        if (this.config) {
          await this.connect(this.config)
        }
      }
    }
  }

  onStatusChange(callback: (status: KernelStatus) => void): () => void {
    this.statusCallbacks.add(callback)
    return () => {
      this.statusCallbacks.delete(callback)
    }
  }
}
