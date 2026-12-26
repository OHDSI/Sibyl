ensure <- function(ok, message) {
  if (!isTRUE(ok)) stop(message, call. = FALSE)
}

scalar <- function(x) is.character(x) && length(x) == 1L && !is.na(x) && nzchar(trimws(x))
sha <- function(path) digest::digest(file = path, algo = "sha256", serialize = FALSE)
identifier <- function(x) scalar(x) && grepl("^[a-zA-Z0-9_.:-]{1,160}$", x)
readJson <- function(path) {
  ensure(file.exists(path), "Missing JSON file")
  tryCatch(jsonlite::read_json(path, simplifyVector = FALSE),
           error = function(e) stop("Invalid JSON file", call. = FALSE))
}

privateFolder <- function() {
  path <- tempfile("sibyl-")
  ensure(dir.create(path, mode = "0700"), "Cannot create private working directory")
  path
}

safePaths <- function(paths) {
  ensure(length(paths) > 0L && length(paths) <= 4096L && !anyDuplicated(tolower(paths)) &&
           all(nchar(paths) <= 512 & grepl("^[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)*$", paths)) &&
           !any(grepl("(^|/)\\.{1,2}(/|$)", paths)), "Invalid or duplicate archive path")
}

# Stream only to regular files we create. Never restore modes, links or device
# entries from an untrusted archive. Bound actual bytes as well as ZIP metadata.
copyEntry <- function(path, name, target, size) {
  source <- unz(path, name, open = "rb")
  on.exit(close(source))
  dest <- file(target, "wb")
  on.exit(close(dest), add = TRUE)
  repeat {
    block <- readBin(source, "raw", min(size + 1, 1048576))
    if (!length(block)) break
    size <- size - length(block)
    ensure(size >= 0, "Expanded archive exceeds declared size")
    writeBin(block, dest)
  }
  ensure(size == 0, "Truncated archive entry")
}

unpack <- function(path, root, results = FALSE) {
  limit <- if (results) 256 * 1024^2 else 64 * 1024^2
  ensure(isTRUE(file.size(path) <= limit), "Archive missing or too large")
  entries <- zip::zip_list(path)
  safePaths(sub("/$", "", entries$filename))
  entries <- entries[!endsWith(entries$filename, "/"), ]
  ensure(sum(entries$uncompressed_size) <= limit, "Expanded archive too large")
  for (i in seq_len(nrow(entries))) {
    name <- entries$filename[i]
    target <- file.path(root, name)
    dir.create(dirname(target), recursive = TRUE, showWarnings = FALSE)
    copyEntry(path, name, target, entries$uncompressed_size[i])
  }
  manifest <- readJson(file.path(root, "manifest.json"))
  ensure(identical(manifest$schemaVersion, "1.0") && identifier(manifest$studyId) &&
           identifier(manifest$revision), "Unsupported or incomplete manifest")
  files <- setdiff(entries$filename, "manifest.json")
  ensure(length(files) > 0 && is.list(manifest$files) &&
           identical(sort(files), sort(names(manifest$files))), "File inventory mismatch")
  for (name in files) {
    ensure(identical(sha(file.path(root, name)), manifest$files[[name]]), "File checksum mismatch")
  }
  ensure(scalar(manifest$specificationSha256) &&
           grepl("^[a-f0-9]{64}$", manifest$specificationSha256), "Invalid specification digest")
  manifest
}

moduleNames <- function(spec) {
  ensure(is.list(spec$moduleSpecifications) && length(spec$moduleSpecifications) > 0,
         "Study must include modules")
  modules <- vapply(spec$moduleSpecifications, function(m) {
    ensure(scalar(m$module) && grepl("^[A-Za-z]+Module$", m$module), "Invalid module name")
    m$module
  }, character(1))
  ensure(!anyDuplicated(modules), "Duplicate module in study")
  unname(modules)
}

rejectSecrets <- function(object) {
  if (!is.list(object)) return(invisible(NULL))
  ensure(!any(tolower(names(object)) %in% c("password", "secret", "token", "accesstoken",
         "connectionstring", "connectiondetails", "authorization", "apikey")),
         "Remove credentials and connection details")
  for (value in object) rejectSecrets(value)
}

validateSpec <- function(spec) {
  moduleNames(spec)
  rejectSecrets(spec)
  ids <- numeric()
  for (resource in spec$sharedResources) {
    for (cohort in resource$cohortDefinitions) {
      id <- cohort$cohortId
      definition <- cohort$cohortDefinition
      if (scalar(definition)) {
        definition <- tryCatch(jsonlite::parse_json(definition), error = function(e) NULL)
        rejectSecrets(definition)
      }
      ensure(is.numeric(id) && length(id) == 1 && is.finite(id) && id == trunc(id) &&
               !id %in% ids && is.list(definition) && length(names(definition)) > 0,
             "Unresolved or duplicate cohort")
      ids <- c(ids, id)
    }
  }
  ensure(length(ids) > 0, "Missing resolved cohorts")
}

readStudy <- function(path, root) {
  m <- unpack(path, root)
  ensure(scalar(m$name) && identical(m$specification, "specification/strategus.json") &&
           identical(m$environment, "environment/renv.lock") &&
           identical(m$specificationSha256, m$files[[m$specification]]) &&
           !is.null(m$files[[m$environment]]), "Invalid study manifest")
  ensure(is.null(m$runnerVersion) || m$runnerVersion %in% c("1.0", "1.0.0"),
         "Incompatible runner version")
  validateSpec(readJson(file.path(root, m$specification)))
  ensure(scalar(readJson(file.path(root, m$environment))$R$Version), "Invalid R lock")
  m
}

validateStudy <- function(path) {
  root <- privateFolder()
  on.exit(unlink(root, recursive = TRUE))
  readStudy(path, root)
}
