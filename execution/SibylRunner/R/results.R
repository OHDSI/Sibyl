identityFields <- c("studyId", "revision", "specificationSha256")
runFields <- c(identityFields, "runId", "method")

timestamp <- function() format(Sys.time(), "%Y-%m-%dT%H:%M:%SZ", tz = "UTC")

checkSidecar <- function(info, manifest, study = NULL, modules = NULL) {
  rejectSecrets(info)
  fields <- c(runFields, "datasetId", "engine", "startedAt", "completedAt",
              "versions", "modules", "environmentSha256")
  ensure(identical(sort(names(info)), sort(fields)) && identifier(info$runId) &&
           identifier(info$datasetId) && identical(info$engine, "Strategus") &&
           scalar(info$method) && info$method %in% c("manual", "prefect") &&
           scalar(info$environmentSha256) && grepl("^[a-f0-9]{64}$", info$environmentSha256),
         "Invalid execution metadata")
  ensure(identical(info[runFields], manifest[runFields]), "Execution identity mismatch")
  if (!is.null(study)) {
    ensure(identical(study[identityFields], info[identityFields]) &&
             identical(info$environmentSha256, study$files[[study$environment]]),
           "Wrong study revision or environment")
  }
  times <- c(info$startedAt, info$completedAt)
  ensure(length(times) == 2 && is.character(times) &&
           all(grepl("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$", times)) &&
           as.POSIXct(times[1], format = "%Y-%m-%dT%H:%M:%SZ", tz = "UTC") <=
           as.POSIXct(times[2], format = "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
         "Invalid execution timestamps")
  ensure(all(c("R", "Strategus") %in% names(info$versions)) &&
           all(vapply(names(info$versions), identifier, logical(1))) &&
           all(vapply(info$versions, identifier, logical(1))), "Invalid versions")
  ensure(length(info$modules) > 0L, "Missing module results")
  actual <- vapply(info$modules, function(m) {
    ensure(identical(sort(names(m)), c("name", "status")) && identifier(m$name) &&
             identical(m$status, "completed"), "Unsuccessful module")
    m$name
  }, character(1))
  ensure(!anyDuplicated(actual) && (is.null(modules) || setequal(actual, modules)),
         "Incomplete module results")
  actual
}

isTable <- function(paths) grepl("\\.(csv|parquet)(\\.gz)?$", paths, ignore.case = TRUE)

checkPayload <- function(root, paths, modules) {
  sizes <- file.size(file.path(root, paths))
  ensure(length(paths) > 0 && all(sizes > 0) && sum(sizes) <= 256 * 1024^2,
         "Missing result data or oversized payload")
  if (identical(paths, "results.zip")) {
    entries <- zip::zip_list(file.path(root, paths))
    safePaths(sub("/$", "", entries$filename))
    ensure(any(isTable(entries$filename) & entries$uncompressed_size > 0) &&
             sum(entries$uncompressed_size) <= 256 * 1024^2, "Invalid viewer ZIP")
  } else if (identical(paths, "results.db.gz")) {
    raw <- file(file.path(root, paths), "rb")
    header <- readBin(raw, "raw", 2)
    close(raw)
    ensure(identical(header, as.raw(c(31, 139))), "Expected a gzip payload")
    stream <- gzfile(file.path(root, paths), "rb")
    on.exit(close(stream))
    ensure(identical(readBin(stream, "raw", 12)[9:12], charToRaw("DUCK")), "Invalid DuckDB payload")
  } else {
    tables <- paths[basename(paths) != "resultsDataModelSpecification.csv"]
    ensure(all(endsWith(paths, ".csv")) && all(dirname(paths) %in% c(modules, "DatabaseMetaData")) &&
             all(modules %in% dirname(tables)),
           "Missing module tables or unexpected result files")
  }
}

# Enumerate without following directory symlinks. Strategus also writes logs
# and local diagnostics beside the export. Only copy shareable tables.
collectFiles <- function(root, prefix = "") {
  folder <- file.path(root, prefix)
  entries <- list.files(folder, all.files = TRUE, no.. = TRUE)
  paths <- paste0(prefix, entries, recycle0 = TRUE)
  files <- character()
  for (p in paths[nzchar(paths)]) {
    full <- file.path(root, p)
    ensure(!nzchar(Sys.readlink(full)), "Symbolic links are not result files")
    if (dir.exists(full)) {
      files <- c(files, collectFiles(root, paste0(p, "/")))
    } else if (isTable(p) || p %in% c("results.zip", "results.db.gz")) {
      ensure(utils::file_test("-f", full), "Expected a regular result file")
      files <- c(files, p)
    }
  }
  files
}

packageResults <- function(study, results, execution, output) {
  root <- privateFolder()
  on.exit(unlink(root, recursive = TRUE))
  m <- readStudy(study, root)
  info <- if (is.character(execution)) readJson(execution) else execution
  modules <- checkSidecar(info, info, m, moduleNames(readJson(file.path(root, m$specification))))
  ensure(dir.exists(results) && !nzchar(Sys.readlink(results)), "Missing results directory")
  paths <- collectFiles(results)
  safePaths(paths)
  checkPayload(results, paths, modules)

  stage <- privateFolder()
  on.exit(unlink(stage, recursive = TRUE), add = TRUE)
  for (p in paths) {
    target <- file.path(stage, "results", p)
    dir.create(dirname(target), recursive = TRUE, showWarnings = FALSE)
    ensure(file.copy(file.path(results, p), target, copy.mode = FALSE), "Cannot stage results")
  }
  jsonlite::write_json(info, file.path(stage, "execution.json"), auto_unbox = TRUE)
  jsonlite::write_json(list(valid = TRUE, status = "passed"), file.path(stage, "validation.json"),
                       auto_unbox = TRUE)
  files <- c("execution.json", "validation.json", paste0("results/", paths))
  checksums <- lapply(files, function(p) sha(file.path(stage, p)))
  names(checksums) <- files
  manifest <- c(list(schemaVersion = "1.0", status = "completed", files = checksums), info[runFields])
  jsonlite::write_json(manifest, file.path(stage, "manifest.json"), auto_unbox = TRUE)

  pending <- tempfile("pending-", tmpdir = normalizePath(dirname(output), mustWork = TRUE), fileext = ".zip")
  on.exit(unlink(pending), add = TRUE)
  zip::zipr(pending, c("manifest.json", files), root = stage, mode = "mirror",
            include_directories = FALSE)
  validateResults(pending, study)
  ensure(file.link(pending, output), "Cannot publish results, choose a new output path")
  invisible(manifest)
}

validateResults <- function(path, study = NULL) {
  root <- privateFolder()
  on.exit(unlink(root, recursive = TRUE))
  manifest <- unpack(path, root, results = TRUE)
  ensure(identical(manifest$status, "completed"), "Incomplete run")
  expected <- modules <- NULL
  if (!is.null(study)) {
    source <- privateFolder()
    on.exit(unlink(source, recursive = TRUE), add = TRUE)
    expected <- readStudy(study, source)
    modules <- moduleNames(readJson(file.path(source, expected$specification)))
  }
  info <- readJson(file.path(root, "execution.json"))
  actual <- checkSidecar(info, manifest, expected, modules)
  validation <- readJson(file.path(root, "validation.json"))
  ensure(isTRUE(validation$valid) && identical(validation$status, "passed"), "Unvalidated results")
  files <- setdiff(names(manifest$files), c("execution.json", "validation.json"))
  ensure(all(startsWith(files, "results/")), "Unexpected result file")
  checkPayload(file.path(root, "results"), substring(files, 9), actual)
  manifest
}
