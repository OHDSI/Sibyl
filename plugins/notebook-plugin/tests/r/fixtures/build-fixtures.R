# Fixture builder for the native R tests of rD2EResults.R
# (specs/001-notebook-results-exploration, task T003).
#
# Usage from another test file:
#   source(file.path(dirname(sys.frame(1)$ofile), "fixtures", "build-fixtures.R"))
#   # or, from plugins/notebook-plugin:  source("tests/r/fixtures/build-fixtures.R")
#   dir <- build_fixtures()          # returns the directory path
#   options(rD2E.results_dir   = dir,
#           rD2E.results_index = file.path(dir, "results-index.json"))
#
# Source data (READ ONLY, never modified):
#   plugins/results-viewer/examples/ohdsi-report-example-results.zip
# Located via, in order: the `zip_path` argument, env var D2E_FIXTURE_ZIP,
# the path relative to this script, then walking up from getwd().
#
# Requires R packages DBI, duckdb, jsonlite. No zip/gzip command line tools needed
# (the gzip is written with gzfile(); the empty ZIP is written byte by byte).
#
# Files written into the directory (file name == result id, like /d2e/results/<id>):
#
#   id          name (in index)   format                              notes
#   ----------  ----------------  ----------------------------------  ------------------------------
#   res-zip     example.zip       ZIP of CSVs (copy of the example)   the reference result
#   res-db      example.db        DuckDB file, same tables as res-zip table = CSV base name,
#                                                                     non-alphanumerics -> "_"
#   res-dbgz    example.db.gz     gzip of res-db                      byte-identical after gunzip
#   res-empty   empty.zip         valid ZIP, zero entries             must fail: no tables
#   res-bad     notes.txt         plain text, not an archive          must fail: not a result file
#   res-dup     example.zip       copy of res-zip, SAME NAME as       duplicate-name -> ambiguity
#                                 res-zip, older addedAt              error listing name/added/id
#
#   results-index.json: array of {id, name, size, addedAt} (size = bytes on disk,
#   addedAt = epoch ms), one entry per file above, newest first:
#   res-zip > res-db > res-dbgz > res-empty > res-bad > res-dup.
#   BASE_ADDED_AT below is the addedAt of res-zip; each following entry is 1 day older.
#
# Not in the index on purpose: a "backend-only" result. Tests simulate it by stubbing
# .rD2E_GET with a name/id that has no entry here.

build_fixtures_base_added_at <- 1767225600000  # 2026-01-01T00:00:00Z, epoch ms

.fixtures_find_zip <- function(zip_path = NULL) {
  if (!is.null(zip_path)) return(normalizePath(zip_path, mustWork = TRUE))
  env <- Sys.getenv("D2E_FIXTURE_ZIP", "")
  if (nzchar(env)) return(normalizePath(env, mustWork = TRUE))
  rel <- file.path("plugins", "results-viewer", "examples", "ohdsi-report-example-results.zip")
  starts <- character()
  # directory of this script when source()d or run via Rscript --file=
  of <- tryCatch(sys.frame(1)$ofile, error = function(e) NULL)
  if (!is.null(of)) starts <- c(starts, dirname(normalizePath(of)))
  fa <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
  if (length(fa)) starts <- c(starts, dirname(normalizePath(fa[1])))
  starts <- c(starts, normalizePath(getwd()))
  for (s in starts) {
    d <- s
    for (i in 1:10) {
      cand <- file.path(d, rel)
      if (file.exists(cand)) return(normalizePath(cand))
      parent <- dirname(d)
      if (identical(parent, d)) break
      d <- parent
    }
  }
  stop("build_fixtures: could not find ", rel, "; pass zip_path= or set D2E_FIXTURE_ZIP")
}

# Minimal valid ZIP with zero entries: just the 22-byte end-of-central-directory record.
.fixtures_write_empty_zip <- function(path) {
  writeBin(as.raw(c(0x50, 0x4b, 0x05, 0x06, rep(0x00, 18))), path)
}

.fixtures_gzip <- function(src, dest) {
  gz <- gzfile(dest, "wb", compression = 6)
  on.exit(close(gz), add = TRUE)
  con <- file(src, "rb")
  on.exit(close(con), add = TRUE)
  repeat {
    chunk <- readBin(con, "raw", 1024 * 1024)
    if (!length(chunk)) break
    writeBin(chunk, gz)
  }
  invisible(dest)
}

# Write every CSV of `zip` into a DuckDB file, mimicking shinylive-app/app.R
# (read.csv + dbWriteTable, table = CSV base name). No schema coercion on purpose.
.fixtures_write_db <- function(zip, db_path) {
  stage <- tempfile("d2e-fixture-csv-")
  dir.create(stage)
  on.exit(unlink(stage, recursive = TRUE), add = TRUE)
  files <- utils::unzip(zip, exdir = stage)
  csvs <- files[grepl("\\.csv$", files, ignore.case = TRUE)]
  drv <- duckdb::duckdb(dbdir = db_path)
  con <- DBI::dbConnect(drv)
  on.exit({
    DBI::dbDisconnect(con)
    duckdb::duckdb_shutdown(drv)
  }, add = TRUE)
  written <- character()
  failed <- character()
  for (f in csvs) {
    tbl <- gsub("[^A-Za-z0-9]", "_", sub("\\.csv$", "", basename(f), ignore.case = TRUE))
    ok <- tryCatch({
      df <- utils::read.csv(f, stringsAsFactors = FALSE)
      DBI::dbWriteTable(con, tbl, df, overwrite = TRUE)
      TRUE
    }, error = function(e) {
      message("build_fixtures: skipped ", basename(f), ": ", conditionMessage(e))
      FALSE
    })
    if (ok) written <- c(written, tbl) else failed <- c(failed, basename(f))
  }
  invisible(list(tables = written, failed = failed))
}

build_fixtures <- function(dir = tempfile("d2e-results-"), zip_path = NULL) {
  stopifnot(requireNamespace("DBI", quietly = TRUE),
            requireNamespace("duckdb", quietly = TRUE),
            requireNamespace("jsonlite", quietly = TRUE))
  src <- .fixtures_find_zip(zip_path)
  dir.create(dir, recursive = TRUE, showWarnings = FALSE)
  p <- function(id) file.path(dir, id)

  # res-zip: the reference archive, copied (source stays untouched)
  stopifnot(file.copy(src, p("res-zip"), overwrite = TRUE))

  # res-db: same tables as a DuckDB file
  unlink(c(p("res-db"), paste0(p("res-db"), ".wal")))
  res <- .fixtures_write_db(src, p("res-db"))
  if (length(res$tables) == 0L) stop("build_fixtures: no table could be written to res-db")

  # res-dbgz: gzip of res-db (byte-identical after gunzip)
  .fixtures_gzip(p("res-db"), p("res-dbgz"))

  # res-empty: valid ZIP with zero CSVs
  .fixtures_write_empty_zip(p("res-empty"))

  # res-bad: not an archive at all
  writeLines(c("This is not a Strategus results archive.",
               "It is plain text used to test the load error path."), p("res-bad"))

  # res-dup: second entry with the same name as res-zip (reuses its content)
  stopifnot(file.copy(p("res-zip"), p("res-dup"), overwrite = TRUE))

  entries <- list(
    c(id = "res-zip",   name = "example.zip"),
    c(id = "res-db",    name = "example.db"),
    c(id = "res-dbgz",  name = "example.db.gz"),
    c(id = "res-empty", name = "empty.zip"),
    c(id = "res-bad",   name = "notes.txt"),
    c(id = "res-dup",   name = "example.zip")
  )
  day_ms <- 86400000
  index <- lapply(seq_along(entries), function(i) {
    e <- entries[[i]]
    list(id = unname(e["id"]), name = unname(e["name"]),
         size = as.numeric(file.size(p(e["id"]))),
         addedAt = build_fixtures_base_added_at - (i - 1) * day_ms)
  })
  writeLines(jsonlite::toJSON(index, auto_unbox = TRUE, digits = NA, pretty = TRUE),
             p("results-index.json"))

  dir
}
