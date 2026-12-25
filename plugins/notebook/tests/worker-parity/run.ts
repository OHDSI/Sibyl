import { WebRKernel } from '../../src/kernels/webr/WebRKernel'
import { PyodideKernel } from '../../src/kernels/pyodide/PyodideKernel'

export async function run(language: 'r' | 'python', source: string) {
  const kernel = language === 'r' ? new WebRKernel() : new PyodideKernel()
  try {
    await kernel.connect(language === 'r'
      ? { type: 'webr', preloadPackages: ['jsonlite'] }
      : { type: 'pyodide', indexUrl: location.origin + '/node_modules/pyodide/' })
    // PyodideKernel executes the builder in __main__. Give those functions
    // the module name imported by the unchanged native Python scenario.
    if (language === 'python') {
      source = `import sys\nsys.modules["strategus_spec_builder"] = sys.modules["__main__"]\n` + source
    }
    let stdout = ''
    for await (const output of kernel.execute(source, language)) {
      if (output.type === 'error') throw new Error(output.evalue)
      if (output.type === 'stream') {
        if (output.name === 'stderr') throw new Error(output.text)
        stdout += output.text
      }
    }
    return JSON.parse(stdout)
  } finally {
    await kernel.disconnect()
  }
}
