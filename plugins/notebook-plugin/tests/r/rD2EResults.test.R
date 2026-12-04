# Native R tests for src/kernels/rD2EResults.R
# (specs/001-notebook-results-exploration, tasks T011 and later extensions).
#
# Run from plugins/notebook-plugin:   Rscript tests/r/rD2EResults.test.R
# (npm script: `npm run test:r`). Exits non-zero when any expectation fails.
#
# Requires: testthat, DBI, duckdb, jsonlite, tibble (RSQLite only for the optional
# sqlite-fallback case). The fixtures come from tests/r/fixtures/build-fixtures.R.
#
# The backend (`GET {TREX__ENDPOINT_URL}/strategus/results`) is simulated by
# stubbing .rD2E_GET; the browser library is a plain directory standing in for the
# WebR mount (options rD2E.results_dir / rD2E.results_index).

# ---- driver: when run with Rscript, hand this very file to testthat -------------
local({
  if (identical(Sys.getenv("TESTTHAT"), "true")) return(invisible())
  file_arg <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
  if (!length(file_arg)) return(invisible())   # sourced by hand: run the tests inline
  if (!requireNamespace("testthat", quietly = TRUE)) {
    cat("testthat is required to run these tests\n")
    quit(status = 2)
  }
  this_file <- normalizePath(file_arg[1])
  Sys.setenv(D2E_PLUGIN_DIR = normalizePath(file.path(dirname(this_file), "..", "..")))
  res <- testthat::test_file(this_file, reporter = "summary", stop_on_failure = FALSE)
  df <- as.data.frame(res)
  n_pass <- sum(df$passed)
  n_fail <- sum(df$failed)
  n_err <- sum(df$error)
  n_skip <- sum(df$skipped)
  cat(sprintf("\nrD2EResults tests: %d passed, %d failed, %d errors, %d skipped (%d test blocks)\n",
              n_pass, n_fail, n_err, n_skip, nrow(df)))
  quit(status = if (n_fail > 0 || n_err > 0) 1L else 0L)
})

library(testthat)

# Messages carry "\u2014" and "\u2192"; compare them as UTF-8 even when the R session was
# started in the C locale.
for (loc in c("en_US.UTF-8", "C.UTF-8", "UTF-8")) {
  if (nzchar(suppressWarnings(Sys.setlocale("LC_CTYPE", loc)))) break
}

# ---- locate things ------------------------------------------------------------------
plugin_dir <- Sys.getenv("D2E_PLUGIN_DIR", "")
if (!nzchar(plugin_dir)) plugin_dir <- normalizePath(file.path(getwd(), "..", ".."))
kernels_dir <- file.path(plugin_dir, "src", "kernels")

source(file.path(plugin_dir, "tests", "r", "fixtures", "build-fixtures.R"), local = TRUE)

# rD2E.R must source cleanly in native R (its WebR calls only happen inside functions)
source(file.path(kernels_dir, "rD2E.R"), local = TRUE)

# ---- stubbed backend -----------------------------------------------------------------
backend <- new.env()
backend$mode <- "ok"        # "ok" | "fail"
backend$response <- list()
backend$calls <- list()

.rD2E_GET <- function(url, headers = list()) {
  backend$calls[[length(backend$calls) + 1L]] <- list(url = url, headers = headers)
  if (identical(backend$mode, "fail")) stop("HTTP GET failed with status 401: unauthorized")
  backend$response
}

Sys.setenv(TREX__ENDPOINT_URL = "http://host.test", TREX__AUTHORIZATION_TOKEN = "tok-123")

source(file.path(kernels_dir, "rD2EResults.R"), local = TRUE)

# ---- fixtures ------------------------------------------------------------------------
fx_dir <- build_fixtures(zip_path = file.path(
  plugin_dir, "..", "results-viewer", "examples", "ohdsi-report-example-results.zip"))
fx_index_path <- file.path(fx_dir, "results-index.json")

iso_utc <- function(ms) format(as.POSIXct(ms / 1000, origin = "1970-01-01", tz = "UTC"),
                               "%Y-%m-%dT%H:%M:%S.000Z", tz = "UTC")

# Backend rows (as .rD2E_from_json would return them) for a set of index entries
backend_rows <- function(index) {
  lapply(index, function(e) list(id = e$id, name = e$name, fileName = "results.zip",
                                 fileSize = e$size, createdAt = iso_utc(e$addedAt)))
}

# Point the library options and the stub backend at a directory + index (list of entries)
use_library <- function(dir, index, backend_only = list(), backend_mode = "ok") {
  idx_path <- file.path(dir, "results-index.json")
  writeLines(jsonlite::toJSON(index, auto_unbox = TRUE, digits = NA), idx_path)
  options(rD2E.results_dir = dir, rD2E.results_index = idx_path)
  backend$mode <- backend_mode
  backend$response <- c(backend_rows(index), backend_only)
  backend$calls <- list()
  invisible(dir)
}

fx_index <- jsonlite::fromJSON(fx_index_path, simplifyVector = FALSE)
# Backend-only result: newest of all, not present in the browser directory
remote_only <- list(list(id = "res-remote", name = "remote-only.zip", fileName = "results.zip",
                         fileSize = 2048, createdAt = iso_utc(build_fixtures_base_added_at + 4 * 86400000)))

use_main <- function(backend_mode = "ok") {
  use_library(fx_dir, fx_index, backend_only = remote_only, backend_mode = backend_mode)
  # keep the fixture's own index file (use_library rewrote it identically)
}

reset_state <- function() .rD2E_drop_result()

n_csv_in_example <- {
  l <- utils::unzip(file.path(fx_dir, "res-zip"), list = TRUE, unzip = "internal")
  sum(grepl("\\.csv$", l$Name, ignore.case = TRUE))
}

# The condition raised by expr (NULL if none); expect_error() return values differ by edition
err_of <- function(expr) {
  e <- tryCatch({ force(expr); NULL }, error = function(e) e)
  expect_false(is.null(e), info = "expected an error")
  e
}

load_quiet <- function(...) {
  out <- utils::capture.output(res <- load_result(...))
  list(result = res, output = out)
}

NO_RESULT_MSG <- "No result is loaded. Run load_result(\"<name>\") first — see list_results()."
NOT_IN_BROWSER <- "not available in this browser"
STUDIES_RESULTS <- "Studies → Results"

# Small ZIPs for the cases the example archive cannot express (needs the system zip tool)
make_zip <- function(files) {
  stage <- tempfile("zipstage-"); dir.create(stage)
  for (nm in names(files)) {   # names may hold folders, e.g. "results/Module/x.csv"
    dir.create(dirname(file.path(stage, nm)), recursive = TRUE, showWarnings = FALSE)
    writeBin(charToRaw(files[[nm]]), file.path(stage, nm))
  }
  zf <- tempfile(fileext = ".zip")
  old <- setwd(stage); on.exit(setwd(old))
  status <- system2("zip", c("-q", shQuote(zf), shQuote(names(files))))
  if (!identical(status, 0L)) stop("zip failed")
  zf
}

# Column types of the loaded database's tables, as a named list of named character vectors
column_types <- function(con) {
  d <- DBI::dbGetQuery(con, paste(
    "SELECT table_name, column_name, data_type FROM information_schema.columns",
    "WHERE table_catalog = current_database() AND table_schema = 'main'",
    "ORDER BY table_name, ordinal_position"))
  lapply(split(d, d$table_name), function(x) stats::setNames(x$data_type, x$column_name))
}

# Per table of the loaded database: the names of the columns that hold no value at all
empty_columns <- function(con) {
  types <- column_types(con)
  out <- lapply(names(types), function(tbl) {
    cols <- names(types[[tbl]])
    q <- paste0("count(", vapply(cols, .rD2E_qi, character(1)), ")", collapse = ", ")
    n <- unlist(DBI::dbGetQuery(con, sprintf("SELECT %s FROM %s", q, .rD2E_qi(tbl))))
    cols[n == 0]
  })
  stats::setNames(out, names(types))
}

# =====================================================================================
# Internals: state, paths, module mapping, sizes
# =====================================================================================

test_that("path options default to the WebR mount and are overridable", {
  old <- options(rD2E.results_dir = NULL, rD2E.results_index = NULL)
  on.exit(options(old), add = TRUE)
  expect_identical(.rD2E_results_dir(), "/d2e/results")
  expect_identical(.rD2E_results_index(), "/d2e/results-index.json")
  options(rD2E.results_dir = "/x/y", rD2E.results_index = "/x/i.json")
  expect_identical(.rD2E_results_dir(), "/x/y")
  expect_identical(.rD2E_results_index(), "/x/i.json")
})

test_that("colour output is off for the session (cell output is plain text)", {
  expect_equal(getOption("cli.num_colors"), 1)
})

test_that(".rD2E_table_module: longest prefix wins; unknown -> Other", {
  tbl <- c("cg_cohort_count", "ci_incidence_summary", "c_attrition", "cd_cohort",
           "cm_result", "sccs_result", "plp_models", "es_cm_result", "es_analysis",
           "tp_analyses", "database_meta_data", "cohort_overlap", "sqlite_sequence",
           "cgx_unknown", "c")
  expect_equal(unname(.rD2E_table_module(tbl)),
               c("Cohort generator", "Cohort incidence", "Characterization", "Cohort diagnostics",
                 "Cohort method", "Self-controlled case series", "Patient-level prediction",
                 "Evidence synthesis", "Evidence synthesis",
                 "Treatment patterns",  # tp_ is not in data-model.md; see the comment in rD2EResults.R
                 "Other", "Other", "Other", "Other", "Other"))
  # a "c_" table never lands in cd_/cg_/ci_/cm_ and vice versa
  expect_equal(.rD2E_table_module("c_cd_thing"), "Characterization")
  expect_equal(.rD2E_table_module(character()), character())
})

test_that(".rD2E_format_size is human readable", {
  expect_equal(.rD2E_format_size(c(0, 512, 1024, 2048, 12.4 * 1024^2, 3 * 1024^3, NA)),
               c("0 B", "512 B", "1.0 KB", "2.0 KB", "12.4 MB", "3.0 GB", NA))
})

# =====================================================================================
# Schema delivery: .rD2E_schema_text vector (WebR) or a directory (native)
# =====================================================================================

test_that("VARCHAR columns come from the schema CSVs, via directory or the WebR text vector", {
  rm_vec <- function() if (exists(".rD2E_schema_text", envir = globalenv(), inherits = FALSE))
    rm(".rD2E_schema_text", envir = globalenv())
  rm_vec()
  on.exit({ rm_vec(); options(rD2E.schema_dir = NULL); .rD2E_results$varchar_map <- NULL }, add = TRUE)

  # 1) directory fallback (default: src/kernels/schemas next to rD2EResults.R)
  .rD2E_results$varchar_map <- NULL
  from_dir <- list(
    cd = .rD2E_varchar_cols_for_table("cd_incidence_rate"),   # prefix stripped -> incidence_rate
    cg = .rD2E_varchar_cols_for_table("cg_cohort_count"),     # declared with the cg_ prefix
    none = .rD2E_varchar_cols_for_table("no_such_table"))
  expect_true(all(c("gender", "age_group", "calendar_year", "database_id") %in% from_dir$cd))
  expect_false("cohort_id" %in% from_dir$cd)
  expect_true("database_id" %in% from_dir$cg)
  expect_length(from_dir$none, 0)

  # 2) the WebR path: a named character vector wins over the directory
  files <- list.files(file.path(kernels_dir, "schemas"), pattern = "\\.csv$", full.names = TRUE)
  vec <- vapply(files, function(f) paste(readLines(f, warn = FALSE), collapse = "\n"), character(1))
  names(vec) <- sub("\\.csv$", "", basename(files))
  assign(".rD2E_schema_text", vec, envir = globalenv())
  options(rD2E.schema_dir = file.path(tempdir(), "does-not-exist"))
  .rD2E_results$varchar_map <- NULL
  expect_identical(.rD2E_varchar_cols_for_table("cd_incidence_rate"), from_dir$cd)
  expect_identical(.rD2E_varchar_cols_for_table("cg_cohort_count"), from_dir$cg)

  # 3) nothing available anywhere -> no coercion, no crash
  rm_vec()
  options(rD2E.schema_dir = file.path(tempdir(), "does-not-exist"))
  .rD2E_results$varchar_map <- NULL
  expect_length(suppressWarnings(.rD2E_varchar_cols_for_table("cd_incidence_rate")), 0)
})

# =====================================================================================
# Before any load
# =====================================================================================

test_that("every R-side entry point says so when nothing is loaded", {
  reset_state()
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
  expect_error(.rD2E_require_loaded(), NO_RESULT_MSG, fixed = TRUE)
})

# =====================================================================================
# list_results()
# =====================================================================================

test_that("list_results(): columns, types, newest first, availability, request shape", {
  use_main()
  lr <- list_results()
  expect_s3_class(lr, "tbl_df")
  expect_named(lr, c("name", "size", "added", "available", "id"))
  expect_type(lr$name, "character")
  expect_type(lr$size, "character")
  expect_s3_class(lr$added, "POSIXct")
  expect_type(lr$available, "logical")
  expect_type(lr$id, "character")

  expect_equal(lr$id, c("res-remote", "res-zip", "res-db", "res-dbgz", "res-empty", "res-bad", "res-dup"))
  expect_equal(lr$available, c(FALSE, rep(TRUE, 6)))
  expect_false(is.unsorted(rev(lr$added)))
  expect_equal(as.numeric(lr$added[lr$id == "res-zip"]),
               as.numeric(as.POSIXct("2026-01-01 00:00:00", tz = "UTC")))
  expect_true(all(grepl("^[0-9.]+ (B|KB|MB|GB)$", lr$size)))
  expect_equal(lr$size[lr$id == "res-remote"], "2.0 KB")

  expect_length(backend$calls, 1)
  expect_identical(backend$calls[[1]]$url, "http://host.test/strategus/results")
  expect_identical(backend$calls[[1]]$headers$Authorization, "Bearer tok-123")
})

test_that("list_results(): backend unreachable or 401 -> warning and the local rows only", {
  use_main(backend_mode = "fail")
  expect_warning(lr <- list_results(),
                 "could not reach the results service; showing results available in this browser",
                 fixed = TRUE)
  expect_warning(list_results(), "reconnect the kernel if your session expired", fixed = TRUE)
  expect_named(lr, c("name", "size", "added", "available", "id"))
  expect_equal(lr$id, c("res-zip", "res-db", "res-dbgz", "res-empty", "res-bad", "res-dup"))
  expect_true(all(lr$available))
  expect_s3_class(lr$added, "POSIXct")
})

test_that("list_results(): empty browser library and empty backend still give the columns", {
  empty_dir <- tempfile("empty-lib-"); dir.create(empty_dir)
  use_library(empty_dir, list())
  lr <- list_results()
  expect_equal(nrow(lr), 0)
  expect_named(lr, c("name", "size", "added", "available", "id"))
  # no index file at all (kernel started before the library was ever mounted)
  options(rD2E.results_index = file.path(empty_dir, "nope.json"))
  backend$mode <- "fail"
  expect_warning(lr2 <- list_results(), "could not reach", fixed = TRUE)
  expect_equal(nrow(lr2), 0)
})

# =====================================================================================
# load_result(): resolution
# =====================================================================================

test_that("load by id, exact name, case-insensitive name; summary line and invisible summary", {
  use_main(); reset_state()

  utils::capture.output(r <- withVisible(load_result(id = "res-zip")))
  expect_false(r$visible)
  expect_named(r$value, c("name", "id", "format", "tables", "skipped"))
  expect_equal(r$value$name, "example.zip")
  expect_equal(r$value$id, "res-zip")
  expect_equal(r$value$format, "zip-csv")
  expect_equal(r$value$tables, n_csv_in_example)
  expect_equal(nrow(r$value$skipped), 0)

  out <- utils::capture.output(load_result(id = "res-zip"))
  expect_equal(out, sprintf("Loaded \"example.zip\": %d tables (0 skipped)", n_csv_in_example))

  # exact name (unique name)
  out <- load_quiet("example.db")
  expect_equal(out$result$id, "res-db")
  expect_equal(out$result$format, "duckdb")
  expect_equal(out$output, sprintf("Loaded \"example.db\": %d tables (0 skipped)", n_csv_in_example))

  # case-insensitive
  out <- load_quiet("EXAMPLE.DB.GZ")
  expect_equal(out$result$id, "res-dbgz")
  expect_equal(out$result$format, "duckdb")

  # id bypasses name matching, even with a wrong or missing name
  out <- load_quiet("something else entirely", id = "res-db")
  expect_equal(out$result$id, "res-db")
  out <- load_quiet(id = "res-dbgz")
  expect_equal(out$result$id, "res-dbgz")
})

test_that("load by name ignoring case and a trailing .zip/.db/.db.gz", {
  dir <- tempfile("lib-stripped-"); dir.create(dir)
  file.copy(file.path(fx_dir, "res-db"), file.path(dir, "x1"))
  file.copy(file.path(fx_dir, "res-zip"), file.path(dir, "x2"))
  idx <- list(
    list(id = "x1", name = "Study One.db", size = 1, addedAt = 1767225600000),
    list(id = "x2", name = "Study Two.ZIP", size = 1, addedAt = 1767139200000))
  use_library(dir, idx); reset_state()

  expect_equal(load_quiet("study one")$result$id, "x1")
  expect_equal(load_quiet("STUDY TWO")$result$id, "x2")
  expect_equal(load_quiet("Study Two.zip")$result$id, "x2")   # case-insensitive exact
  expect_equal(load_quiet("study two.zip")$result$format, "zip-csv")
})

test_that("load by the name Studies shows: extension dropped, _ and - read as spaces (S5)", {
  # Studies -> Results shows displayName(name): the archive extension is dropped and every run
  # of "_" / "-" becomes one space. The same text must load.
  dir <- tempfile("lib-display-"); dir.create(dir)
  file.copy(file.path(fx_dir, "res-zip"), file.path(dir, "x1"))
  file.copy(file.path(fx_dir, "res-db"), file.path(dir, "x2"))
  idx <- list(
    list(id = "x1", name = "My_Study-run 2026.zip", size = 1, addedAt = 1767225600000),
    list(id = "x2", name = "Other__Study--v2.db", size = 1, addedAt = 1767139200000))
  use_library(dir, idx); reset_state()

  expect_equal(load_quiet("My Study run 2026")$result$id, "x1")
  expect_equal(load_quiet("my study RUN 2026")$result$id, "x1")      # case-insensitive
  expect_equal(load_quiet("Other Study v2")$result$id, "x2")          # runs collapse to one space
  expect_equal(load_quiet("  Other   Study  v2 ")$result$id, "x2")   # stray spaces tolerated
  # the stored name and the id keep working
  expect_equal(load_quiet("My_Study-run 2026.zip")$result$id, "x1")
  expect_equal(load_quiet("My_Study-run 2026")$result$id, "x1")
  expect_equal(load_quiet(id = "x2")$result$id, "x2")
  # a display name that is not there still fails clearly
  expect_error(load_result("My Study run 2027"), "No result matches", fixed = TRUE)
})

test_that("two stored names that read the same in Studies are ambiguous and listed by id (S5)", {
  dir <- tempfile("lib-display-dup-"); dir.create(dir)
  file.copy(file.path(fx_dir, "res-zip"), file.path(dir, "d1"))
  file.copy(file.path(fx_dir, "res-db"), file.path(dir, "d2"))
  idx <- list(
    list(id = "d1", name = "a_b.zip", size = 1, addedAt = 1767225600000),
    list(id = "d2", name = "a-b.db", size = 1, addedAt = 1767139200000))
  use_library(dir, idx); reset_state()
  msg <- conditionMessage(err_of(load_result("a b")))
  expect_match(msg, "matches 2 results", fixed = TRUE)
  expect_match(msg, "d1", fixed = TRUE)
  expect_match(msg, "d2", fixed = TRUE)
  expect_match(msg, "id = ", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)   # nothing loaded
  # an exact stored name is still unambiguous (earlier rules win), and the id resolves it
  expect_equal(load_quiet("a_b.zip")$result$id, "d1")
  expect_equal(load_quiet(id = "d2")$result$id, "d2")
})

test_that("an index id that could leave the results directory is ignored (N11)", {
  root <- tempfile("lib-unsafe-"); dir.create(root)
  dir <- file.path(root, "lib"); dir.create(dir)
  file.copy(file.path(fx_dir, "res-zip"), file.path(dir, "ok1"))
  file.copy(file.path(fx_dir, "res-zip"), file.path(root, "outside.zip"))   # reachable via ../
  idx <- list(
    list(id = "ok1", name = "fine.zip", size = 1, addedAt = 1767225600000),
    list(id = "../outside.zip", name = "escape.zip", size = 1, addedAt = 1767225600000),
    list(id = "sub/x", name = "nested.zip", size = 1, addedAt = 1767225600000),
    list(id = "..", name = "dots.zip", size = 1, addedAt = 1767225600000),
    list(id = "a\\b", name = "backslash.zip", size = 1, addedAt = 1767225600000))
  use_library(dir, idx); reset_state()
  expect_equal(.rD2E_read_index()$id, "ok1")
  expect_false("escape.zip" %in% list_results()$name[list_results()$available])
  expect_error(load_result(id = "../outside.zip"))
  expect_error(load_result("escape.zip"))
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)   # nothing was loaded
  expect_equal(load_quiet("fine")$result$id, "ok1")
})

test_that("tables and columns whose names start with a digit or contain quotes load and read (N4)", {
  zf <- make_zip(list("1abc.csv" = "x,y\n1,2\n3,4\n", "select.csv" = "a\n1\n"))
  dbf <- tempfile(fileext = ".db")
  dcon <- DBI::dbConnect(duckdb::duckdb(dbdir = dbf))
  DBI::dbExecute(dcon, "CREATE TABLE \"9lives\" AS SELECT 1 AS \"1st col\", 2 AS \"q\"\"uote\"")
  DBI::dbExecute(dcon, "CREATE TABLE \"we\"\"ird\" AS SELECT 5 AS v")
  DBI::dbDisconnect(dcon, shutdown = TRUE)

  dir <- tempfile("lib-digits-"); dir.create(dir)
  file.copy(zf, file.path(dir, "z1")); file.copy(dbf, file.path(dir, "d1"))
  idx <- list(list(id = "z1", name = "digits.zip", size = 1, addedAt = 1767225600000),
              list(id = "d1", name = "digits.db", size = 1, addedAt = 1767139200000))
  use_library(dir, idx); reset_state()

  r <- load_quiet(id = "z1")
  expect_equal(nrow(r$result$skipped), 0)
  expect_setequal(list_result_tables()$table, c("1abc", "select"))
  expect_equal(nrow(get_result_table("1abc")), 2L)
  expect_equal(get_result_table("1abc", columns = "y", filter = "x = 3")$y, 4L)
  expect_equal(query_result("SELECT count(*) AS n FROM \"1abc\"")$n, 2)
  expect_equal(nrow(get_result_table("select")), 1L)
  out <- utils::capture.output(describe_result_table("1abc"))
  expect_true(any(grepl("1abc", out, fixed = TRUE)))

  r <- load_quiet(id = "d1")
  expect_equal(nrow(r$result$skipped), 0)
  expect_setequal(list_result_tables()$table, c("9lives", "we\"ird"))
  x <- get_result_table("9lives", columns = c("1st col", "q\"uote"))
  expect_named(x, c("1st col", "q\"uote"))
  expect_equal(get_result_table("we\"ird")$v, 5)
})

test_that("a result in the browser but unknown to the backend loads by id", {
  dir <- tempfile("lib-local-"); dir.create(dir)
  file.copy(file.path(fx_dir, "res-db"), file.path(dir, "r_local_1"))
  use_library(dir, list(list(id = "r_local_1", name = "imported.db", size = 1, addedAt = 1767225600000)),
              backend_only = list())
  backend$response <- list()       # backend knows nothing
  reset_state()
  expect_equal(load_quiet(id = "r_local_1")$result$name, "imported.db")
  expect_length(backend$calls, 0)  # local id hit never needs the network
})

test_that("a name that matches several results fails and lists name, added, id", {
  use_main(); reset_state()
  err <- err_of(load_result("example.zip"))
  msg <- conditionMessage(err)
  expect_match(msg, "example.zip", fixed = TRUE)
  expect_match(msg, "res-zip", fixed = TRUE)
  expect_match(msg, "res-dup", fixed = TRUE)
  expect_match(msg, "2026-01-01", fixed = TRUE)
  expect_match(msg, "2025-12-27", fixed = TRUE)
  expect_match(msg, "id = ", fixed = TRUE)       # tells the user how to disambiguate
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)   # nothing loaded
  # the extension-less name matches 4 stored results: ambiguous too
  expect_error(load_result("example"), "res-dbgz", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
  # the id resolves it
  expect_equal(load_quiet(id = "res-dup")$result$id, "res-dup")
})

test_that("a backend result that is not in this browser cannot be loaded", {
  use_main(); reset_state()
  err <- err_of(load_result("remote-only.zip"))
  expect_match(conditionMessage(err), NOT_IN_BROWSER, fixed = TRUE)
  expect_match(conditionMessage(err), STUDIES_RESULTS, fixed = TRUE)
  err <- err_of(load_result(id = "res-remote"))
  expect_match(conditionMessage(err), NOT_IN_BROWSER, fixed = TRUE)
  expect_match(conditionMessage(err), STUDIES_RESULTS, fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
})

test_that("no match -> error pointing to list_results()", {
  use_main(); reset_state()
  expect_error(load_result("does not exist"), "list_results()", fixed = TRUE)
  expect_error(load_result(id = "nope"), "list_results()", fixed = TRUE)
  expect_error(load_result(), "name")                       # nothing to match
  expect_error(load_result(c("a", "b")), "single")          # not a single string
})

test_that("name matching works from the local rows when the backend is unreachable", {
  use_main(backend_mode = "fail"); reset_state()
  expect_warning(out <- load_quiet("example.db"), "could not reach the results service", fixed = TRUE)
  expect_equal(out$result$id, "res-db")
})

test_that("loading never asks the backend for a download", {
  use_main(); reset_state()
  load_quiet(id = "res-zip"); load_quiet("example.db")
  urls <- vapply(backend$calls, function(x) x$url, character(1))
  expect_false(any(grepl("download", urls, fixed = TRUE)))
})

# =====================================================================================
# load_result(): loaders, list_result_tables(), format parity (SC-005), replacement
# =====================================================================================

test_that("list_result_tables(): columns, types, ordering, modules, row counts", {
  use_main(); reset_state()
  load_quiet(id = "res-zip")
  tb <- list_result_tables()
  expect_s3_class(tb, "tbl_df")
  expect_named(tb, c("table", "module", "rows"))
  expect_type(tb$table, "character")
  expect_type(tb$module, "character")
  expect_type(tb$rows, "integer")
  expect_equal(nrow(tb), n_csv_in_example)
  expect_equal(order(tb$module, tb$table, method = "radix"), seq_len(nrow(tb)))
  expect_equal(tb$module[tb$table == "cg_cohort_count"], "Cohort generator")
  expect_equal(tb$module[tb$table == "ci_incidence_summary"], "Cohort incidence")
  expect_equal(tb$module[tb$table == "c_attrition"], "Characterization")
  expect_equal(tb$module[tb$table == "tp_analyses"], "Treatment patterns")
  expect_equal(tb$module[tb$table == "database_meta_data"], "Other")
  # row counts match the source CSV
  stage <- tempfile("src-"); dir.create(stage)
  utils::unzip(file.path(fx_dir, "res-zip"), files = c("cg_cohort_count.csv", "cd_incidence_rate.csv"),
               exdir = stage, unzip = "internal")
  expect_equal(tb$rows[tb$table == "cg_cohort_count"],
               nrow(utils::read.csv(file.path(stage, "cg_cohort_count.csv"))))
  expect_equal(tb$rows[tb$table == "cd_incidence_rate"],
               nrow(utils::read.csv(file.path(stage, "cd_incidence_rate.csv"))))
  # header-only CSVs load as 0-row tables
  expect_true(any(tb$rows == 0L))
  expect_equal(.rD2E_results$format, "zip-csv")
})

test_that("ZIP, .db and .db.gz give identical table names, row counts and column types (SC-005)", {
  use_main(); reset_state()
  snap <- function(id) {
    load_quiet(id = id)
    tb <- list_result_tables()
    list(tables = tb[order(tb$table, method = "radix"), ], types = column_types(.rD2E_results$con),
         empty = empty_columns(.rD2E_results$con))
  }
  z <- snap("res-zip"); d <- snap("res-db"); g <- snap("res-dbgz")

  # same table names and row counts for ALL tables
  expect_equal(z$tables$table, d$tables$table)
  expect_equal(z$tables$table, g$tables$table)
  expect_equal(z$tables$rows, d$tables$rows)
  expect_equal(z$tables$rows, g$tables$rows)
  expect_equal(z$tables$module, d$tables$module)
  expect_equal(sort(names(z$types)), sort(names(d$types)))
  # same column NAMES for all tables
  expect_equal(lapply(z$types, names)[sort(names(z$types))], lapply(d$types, names)[sort(names(d$types))])

  # Column TYPES are compared for non-empty tables only. The 17 header-only CSVs have no
  # values to infer from: read.csv/dbWriteTable give them logical (BOOLEAN) columns in
  # every format, but the fixture .db is written with no schema coercion, so for empty
  # tables the declared-VARCHAR columns are the only ones where a difference could arise.
  # For non-empty tables the types must be identical, including identifier columns that the
  # OHDSI schema declares VARCHAR (calendar_year, database_id, ...) even though read.csv
  # infers integers for them (FR-014).
  #
  # Columns without a single value are left out of that comparison too: the fixture .db is
  # written with plain read.csv inference (BOOLEAN), while the loader types an empty column
  # VARCHAR or as the schema declares it. That difference is the point of the next test
  # ("an all-empty CSV column is never BOOLEAN").
  nonempty <- z$tables$table[z$tables$rows > 0L]
  expect_gt(length(nonempty), 100)
  with_values <- function(x) {
    stats::setNames(lapply(nonempty, function(t) {
      x$types[[t]][!(names(x$types[[t]]) %in% z$empty[[t]])]
    }), nonempty)
  }
  expect_equal(with_values(z), with_values(d))
  expect_equal(with_values(z), with_values(g))
  expect_gt(sum(lengths(z$empty[nonempty])), 0L)   # the example does have empty columns
  # and the schema-declared VARCHAR coercion is really applied
  expect_equal(unname(z$types$cd_incidence_rate["calendar_year"]), "VARCHAR")
  expect_equal(unname(d$types$cd_incidence_rate["calendar_year"]), "VARCHAR")
  expect_equal(unname(z$types$cd_incidence_rate["cohort_id"]), "INTEGER")
})

test_that("a second load leaves no table of the first; connection of the first is closed", {
  use_main(); reset_state()
  # first result: a tiny database with a table that exists nowhere else
  dir <- tempfile("lib-small-"); dir.create(dir)
  drv <- duckdb::duckdb(dbdir = file.path(dir, "s1")); con <- DBI::dbConnect(drv)
  DBI::dbWriteTable(con, "only_in_small", data.frame(a = 1:3, b = c("x", "y", "z")))
  DBI::dbDisconnect(con); duckdb::duckdb_shutdown(drv)
  idx <- list(list(id = "s1", name = "small.db", size = 1, addedAt = 1767225600000),
              list(id = "res-zip", name = "example.zip", size = 1, addedAt = 1767139200000))
  file.copy(file.path(fx_dir, "res-zip"), file.path(dir, "res-zip"))
  use_library(dir, idx); reset_state()

  load_quiet(id = "s1")
  expect_equal(list_result_tables()$table, "only_in_small")
  expect_equal(list_result_tables()$rows, 3L)
  old_con <- .rD2E_results$con
  expect_true(DBI::dbIsValid(old_con))

  load_quiet(id = "res-zip")
  expect_false("only_in_small" %in% list_result_tables()$table)
  expect_equal(nrow(list_result_tables()), n_csv_in_example)
  expect_false(DBI::dbIsValid(old_con))
  expect_equal(.rD2E_results$id, "res-zip")

  # and back again: the ZIP's tables are gone
  load_quiet(id = "s1")
  expect_equal(list_result_tables()$table, "only_in_small")
})

test_that("extracted CSVs and temporary files are cleaned up", {
  use_main(); reset_state()
  count_csv <- function() length(list.files(tempdir(), pattern = "\\.csv$", recursive = TRUE, ignore.case = TRUE))
  before <- count_csv()
  load_quiet(id = "res-zip")
  expect_equal(count_csv(), before)
  # the gunzipped copy of a .db.gz lives while loaded, and is removed when replaced/dropped
  load_quiet(id = "res-dbgz")
  tmp_db <- .rD2E_results$tmp_files
  expect_gt(length(tmp_db), 0)
  expect_true(all(file.exists(tmp_db)))
  load_quiet(id = "res-zip")
  expect_false(any(file.exists(tmp_db)))
})

test_that("the temporary copy of the zip (and the extraction dir) is always removed", {
  use_main(); reset_state()
  count_tmp <- function() length(list.files(tempdir(), pattern = "^d2e-(zip|result)-", recursive = TRUE,
                                            include.dirs = TRUE, all.files = TRUE))
  before <- count_tmp()
  load_quiet(id = "res-zip")
  expect_equal(count_tmp(), before)
  # failures: not a zip, empty archive, simulated failure while finishing
  for (id in c("res-bad", "res-empty")) {
    expect_error(load_result(id = id))
    expect_equal(count_tmp(), before)
  }
  real <- .rD2E_catalogue
  .rD2E_catalogue <<- function(...) stop("simulated failure")
  on.exit(.rD2E_catalogue <<- real, add = TRUE)
  expect_error(load_result(id = "res-zip"), "simulated failure", fixed = TRUE)
  .rD2E_catalogue <<- real
  expect_equal(count_tmp(), before)
  # an unreadable stored file (copy fails) is a clear error and leaves nothing behind
  dir <- tempfile("lib-unreadable-"); dir.create(dir)
  use_library(dir, list(list(id = "gone", name = "gone.zip", size = 1, addedAt = 1767225600000)))
  expect_error(load_result(id = "gone"), "gone.zip", fixed = TRUE)
  expect_equal(count_tmp(), before)
})

test_that("DuckDB register + CREATE TABLE AS gives the same tables as dbWriteTable (types, NAs)", {
  drv <- duckdb::duckdb(dbdir = ":memory:")
  con <- DBI::dbConnect(drv)
  on.exit({ DBI::dbDisconnect(con); duckdb::duckdb_shutdown(drv) }, add = TRUE)
  df <- data.frame(
    i = c(1L, NA, 3L), d = c(1.5, NA, -2), s = c("a", NA, "x,y"), b = c(TRUE, NA, FALSE),
    chr_num = c("1", "2", NA), all_na = c(NA, NA, NA), stringsAsFactors = FALSE)
  df$f <- factor(c("u", NA, "v"))
  df$when <- as.Date(c("2026-01-02", NA, "2026-03-04"))
  .rD2E_write_table(con, "via_register", df)
  DBI::dbWriteTable(con, "via_write", df)
  # no leftover registration, and the table list holds only the two tables
  expect_equal(sort(DBI::dbListTables(con)), c("via_register", "via_write"))
  ty <- column_types(con)
  expect_equal(ty$via_register, ty$via_write)
  a <- DBI::dbGetQuery(con, "SELECT * FROM via_register")
  b <- DBI::dbGetQuery(con, "SELECT * FROM via_write")
  expect_equal(a, b)
  expect_equal(sum(is.na(a)), sum(is.na(df)))
  # zero-row (header-only) frames work, and a name clash is an error that leaves the view gone
  empty <- utils::read.csv(text = "a,b\n", stringsAsFactors = FALSE)
  .rD2E_write_table(con, "empty_t", empty)
  expect_equal(DBI::dbGetQuery(con, "SELECT count(*) AS n FROM empty_t")$n, 0)
  expect_error(.rD2E_write_table(con, "via_register", df))
  .rD2E_write_table(con, "after_error", df)
  expect_true("after_error" %in% DBI::dbListTables(con))
})

test_that("failed loads leave no result behind and no temp files (FR-020)", {
  use_main(); reset_state()
  load_quiet(id = "res-zip")
  expect_true(DBI::dbIsValid(.rD2E_results$con))

  err <- err_of(load_result(id = "res-bad"))
  expect_match(conditionMessage(err), "notes.txt", fixed = TRUE)
  expect_match(conditionMessage(err), "ZIP", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
  expect_null(.rD2E_results$con)

  load_quiet(id = "res-zip")
  err <- err_of(load_result(id = "res-empty"))
  expect_match(conditionMessage(err), "empty.zip", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)

  # the same names fail the same way when selected by name
  expect_error(load_result("notes.txt"), "notes.txt", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
})

test_that("an index entry whose file is missing is a clear load error, not a crash", {
  dir <- tempfile("lib-missing-"); dir.create(dir)
  use_library(dir, list(list(id = "gone", name = "gone.zip", size = 1, addedAt = 1767225600000)))
  reset_state()
  err <- err_of(load_result(id = "gone"))
  expect_match(conditionMessage(err), "gone.zip", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
})

test_that("a readable archive without CSV tables is an error naming the file", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  dir <- tempfile("lib-nocsv-"); dir.create(dir)
  file.copy(make_zip(list("readme.txt" = "no tables here\n")), file.path(dir, "nocsv"))
  use_library(dir, list(list(id = "nocsv", name = "no-tables.zip", size = 1, addedAt = 1767225600000)))
  reset_state()
  err <- err_of(load_result(id = "nocsv"))
  expect_match(conditionMessage(err), "no-tables.zip", fixed = TRUE)
  expect_match(conditionMessage(err), "no tables", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
})

test_that("unreadable tables are skipped with a warning; the rest loads", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  dir <- tempfile("lib-skip-"); dir.create(dir)
  file.copy(make_zip(list("good_table.csv" = "id,label\n1,a\n2,b\n",
                          "broken.csv" = "",               # zero bytes: read.csv fails
                          "Another-Table.csv" = "x\n5\n",  # name sanitised to Another_Table
                          "notes.txt" = "ignored")),
            file.path(dir, "partial"))
  use_library(dir, list(list(id = "partial", name = "partial.zip", size = 1, addedAt = 1767225600000)))
  reset_state()
  expect_warning(out <- load_quiet(id = "partial"), "broken.csv", fixed = TRUE)
  expect_equal(out$output, "Loaded \"partial.zip\": 2 tables (1 skipped)")
  expect_equal(out$result$tables, 2L)
  expect_equal(nrow(out$result$skipped), 1)
  expect_named(out$result$skipped, c("file", "reason"))
  expect_equal(out$result$skipped$file, "broken.csv")
  expect_true(nzchar(out$result$skipped$reason))
  expect_equal(sort(list_result_tables()$table), c("Another_Table", "good_table"))
  expect_equal(list_result_tables()$rows[list_result_tables()$table == "good_table"], 2L)
})

test_that("a load that fails midway ends in state none (nothing is published)", {
  use_main(); reset_state()
  load_quiet(id = "res-db")
  real <- .rD2E_catalogue
  .rD2E_catalogue <<- function(...) stop("simulated failure while finishing the load")
  on.exit(.rD2E_catalogue <<- real, add = TRUE)
  expect_error(load_result(id = "res-zip"), "simulated failure", fixed = TRUE)
  .rD2E_catalogue <<- real
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
  expect_null(.rD2E_results$con)
  expect_null(.rD2E_results$id)
  # and the session is usable again
  expect_equal(load_quiet(id = "res-zip")$result$tables, n_csv_in_example)
})

test_that("RSQLite fallback loads a CSV archive when DuckDB is unavailable (optional)", {
  skip_if_not_installed("RSQLite")
  use_main(); reset_state()
  old <- options(rD2E.backend = "sqlite"); on.exit(options(old), add = TRUE)
  # SQLite reserves the "sqlite_" prefix, so the archive's sqlite_sequence.csv is skipped
  expect_warning(out <- load_quiet(id = "res-zip"), "sqlite_sequence.csv", fixed = TRUE)
  expect_equal(out$result$tables, n_csv_in_example - 1L)
  expect_equal(nrow(out$result$skipped), 1)
  expect_equal(nrow(list_result_tables()), n_csv_in_example - 1L)
  # binary database files need DuckDB
  expect_error(load_result(id = "res-db"), "DuckDB", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
})

test_that("only one result is held: dropping releases the connection", {
  use_main(); reset_state()
  load_quiet(id = "res-db")
  con <- .rD2E_results$con
  .rD2E_drop_result()
  expect_false(DBI::dbIsValid(con))
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)
})

# =====================================================================================
# User story 2 (tasks T025): describe_result_table(), get_result_table(), query_result(),
# result_connection()
# =====================================================================================

LIMIT_MSG <- "`limit` must be a positive whole number"
FILTER_MSG <- "`filter` must be a single non-empty string"

# Source CSV of a table of the example archive, read the way the loader reads it
source_csv <- function(table) {
  stage <- tempfile("src-"); dir.create(stage)
  on.exit(unlink(stage, recursive = TRUE))
  utils::unzip(file.path(fx_dir, "res-zip"), files = paste0(table, ".csv"), exdir = stage,
               unzip = "internal")
  .rD2E_read_csv_table(file.path(stage, paste0(table, ".csv")), table)
}

# Plain data.frame of a tibble, for comparisons that ignore the tibble class
plain <- function(x) { x <- as.data.frame(x, stringsAsFactors = FALSE); rownames(x) <- NULL; x }

# Replace the loaded result by a small hand-made database (tables whose names or columns need
# quoting; the example archive has none). `build(con)` creates the tables.
use_synthetic <- function(build, tables) {
  reset_state()
  h <- .rD2E_db_open()
  build(h$con)
  .rD2E_lock_connection(h$con, h$backend)
  e <- .rD2E_results
  e$id <- "synthetic"; e$name <- "synthetic.zip"; e$format <- "zip-csv"
  e$con <- h$con; e$drv <- h$drv; e$backend <- h$backend
  e$tables <- tibble::tibble(table = tables, module = .rD2E_table_module(tables),
                             rows = rep(1L, length(tables)))
  e$skipped <- data.frame(file = character(), reason = character())
  e$tmp_files <- character()
  invisible(e)
}

row_count <- function(table) {
  DBI::dbGetQuery(.rD2E_results$con,
                  sprintf("SELECT count(*) AS n FROM %s", DBI::dbQuoteIdentifier(.rD2E_results$con, table)))$n
}

test_that("describe/get/query/connection say so when nothing is loaded", {
  reset_state()
  expect_error(describe_result_table("cg_cohort_count"), NO_RESULT_MSG, fixed = TRUE)
  expect_error(get_result_table("cg_cohort_count"), NO_RESULT_MSG, fixed = TRUE)
  expect_error(query_result("SELECT 1"), NO_RESULT_MSG, fixed = TRUE)
  expect_error(result_connection(), NO_RESULT_MSG, fixed = TRUE)
  # the load check comes before argument checks, so a bad call before a load still says what to do
  expect_error(get_result_table(NULL), NO_RESULT_MSG, fixed = TRUE)
  expect_error(query_result(NULL), NO_RESULT_MSG, fixed = TRUE)
})

# ---- describe_result_table() --------------------------------------------------------

test_that("describe_result_table(): prints name + type and the first n rows, returns the columns invisibly", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  v <- NULL
  out <- utils::capture.output(v <- withVisible(describe_result_table("cg_cohort_count")))
  expect_false(v$visible)
  cols <- v$value
  expect_s3_class(cols, "tbl_df")
  expect_named(cols, c("column", "type"))
  expect_equal(cols$column, c("database_id", "cohort_id", "cohort_entries", "cohort_subjects"))
  expect_equal(cols$type, c("VARCHAR", "INTEGER", "INTEGER", "INTEGER"))
  txt <- paste(out, collapse = "\n")
  expect_match(txt, "cg_cohort_count", fixed = TRUE)
  expect_match(txt, "17 rows", fixed = TRUE)      # the table header: row count
  for (c in cols$column) expect_match(txt, c, fixed = TRUE)
  expect_match(txt, "VARCHAR", fixed = TRUE)
  expect_match(txt, "INTEGER", fixed = TRUE)
  # first 5 rows of the data are printed (values of the first rows of the CSV)
  expect_match(txt, "388020256", fixed = TRUE)
  expect_match(txt, "1732", fixed = TRUE)
  expect_match(txt, "A tibble: 5 .{1,3} 4")
})

test_that("describe_result_table(): n controls the sample; n = 0 prints no rows", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  out2 <- paste(utils::capture.output(describe_result_table("cg_cohort_count", n = 2)), collapse = "\n")
  expect_match(out2, "A tibble: 2 .{1,3} 4")
  expect_no_match(out2, "A tibble: 5")
  out0 <- paste(utils::capture.output(describe_result_table("cg_cohort_count", n = 0)), collapse = "\n")
  expect_match(out0, "cohort_entries", fixed = TRUE)
  expect_no_match(out0, "A tibble: [0-9]+ .{1,3} 4")
  for (bad in list(-1, 1.5, NA, "3", c(1, 2), NULL, Inf)) {
    expect_error(describe_result_table("cg_cohort_count", n = bad),
                 "`n` must be a non-negative whole number", fixed = TRUE)
  }
})

test_that("describe_result_table(): an empty table still describes its columns", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  tb <- list_result_tables()
  empty <- tb$table[tb$rows == 0L][1]
  out <- NULL
  expect_error(out <- utils::capture.output(cols <- describe_result_table(empty)), NA)
  expect_gt(nrow(cols), 0)
  expect_match(paste(out, collapse = "\n"), "0 rows", fixed = TRUE)
})

test_that("describe_result_table(): a wide table is truncated to the width, not wrapped", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  out <- utils::capture.output(describe_result_table("ci_incidence_summary"))   # 21 columns
  expect_lte(max(nchar(out, type = "width")), 120)
  expect_true(any(grepl("more variable", out)))              # footer names the omitted columns
  # even when the session width is huge (webR sets a large `width`), the output stays readable
  old <- options(width = 1000); on.exit(options(old), add = TRUE)
  out2 <- utils::capture.output(describe_result_table("ci_incidence_summary"))
  expect_lte(max(nchar(out2, type = "width")), 120)
  expect_true(any(grepl("more variable", out2)))
  # a narrow session width is honoured
  options(width = 70)
  out3 <- utils::capture.output(describe_result_table("ci_incidence_summary"))
  expect_lte(max(nchar(out3, type = "width")), 70)
  expect_true(any(grepl("more variable", out3)))
})

test_that("describe_result_table(): unknown table is reported with the name given", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  e <- err_of(describe_result_table("nope_table"))
  expect_match(conditionMessage(e), "nope_table", fixed = TRUE)
  expect_match(conditionMessage(e), "see list_result_tables()", fixed = TRUE)
})

# ---- get_result_table() -------------------------------------------------------------

test_that("get_result_table(): no options returns the table exactly as loaded", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  x <- get_result_table("cg_cohort_count")
  expect_s3_class(x, "tbl_df")
  # the raw source CSV; database_id is declared VARCHAR by the schema, everything else keeps
  # the type read.csv infers
  stage <- tempfile("src-"); dir.create(stage)
  utils::unzip(file.path(fx_dir, "res-zip"), files = "cg_cohort_count.csv", exdir = stage,
               unzip = "internal")
  src <- utils::read.csv(file.path(stage, "cg_cohort_count.csv"), stringsAsFactors = FALSE)
  src$database_id <- as.character(src$database_id)
  expect_equal(plain(x), src, ignore_attr = TRUE)
  expect_equal(vapply(x, function(c) class(c)[1], ""),
               c(database_id = "character", cohort_id = "integer", cohort_entries = "integer",
                 cohort_subjects = "integer"))
  # a larger table, 20,574 rows, equals what the loader read from the CSV
  big <- get_result_table("cd_incidence_rate")
  expect_equal(nrow(big), 20574L)
  expect_equal(plain(big), source_csv("cd_incidence_rate"), ignore_attr = TRUE)
  expect_type(big$calendar_year, "character")   # schema-declared VARCHAR
})

test_that("get_result_table(): the same table has the same data and types in every file format", {
  use_main(); reset_state()
  load_quiet(id = "res-zip"); z <- get_result_table("cd_incidence_rate")
  load_quiet(id = "res-db"); d <- get_result_table("cd_incidence_rate")
  load_quiet(id = "res-dbgz"); g <- get_result_table("cd_incidence_rate")
  expect_equal(z, d)
  expect_equal(z, g)
})

test_that("get_result_table(): every table can be fetched, with the catalogue's row count and plain R types", {
  use_main(); reset_state()
  ok_class <- c("integer", "numeric", "character", "logical", "Date", "POSIXct")
  for (id in c("res-zip", "res-db")) {
    load_quiet(id = id)
    tb <- list_result_tables()
    for (i in seq_len(nrow(tb))) {
      x <- get_result_table(tb$table[i])
      expect_equal(nrow(x), tb$rows[i], info = paste(id, tb$table[i]))
      cls <- vapply(x, function(c) class(c)[1], "")
      expect_true(all(cls %in% ok_class), info = paste(id, tb$table[i], paste(cls, collapse = ",")))
    }
  }
})

test_that("get_result_table(): columns, filter and limit restrict as stated", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  src <- source_csv("cd_incidence_rate")

  # columns: only those, in the order given
  x <- get_result_table("cd_incidence_rate", columns = c("incidence_rate", "cohort_id"))
  expect_named(x, c("incidence_rate", "cohort_id"))
  expect_equal(nrow(x), nrow(src))
  expect_equal(x$incidence_rate, src$incidence_rate)

  # filter: one SQL condition, as written by the user
  want <- src[src$cohort_id == 1 & !is.na(src$gender) & src$gender == "Female", ]
  f <- get_result_table("cd_incidence_rate", filter = "cohort_id = 1 AND gender = 'Female'")
  expect_equal(nrow(f), nrow(want))
  expect_equal(plain(f), plain(want))
  # a filter with OR is one condition, not split by the WHERE it is placed in
  f2 <- get_result_table("cd_incidence_rate", columns = "cohort_id", filter = "cohort_id = 1 OR cohort_id = 2")
  expect_equal(nrow(f2), sum(src$cohort_id %in% c(1, 2)))
  # a trailing line comment in the filter cannot swallow the rest of the statement
  f3 <- get_result_table("cd_incidence_rate", filter = "cohort_id = 1 -- only cohort 1", limit = 2)
  expect_equal(nrow(f3), 2)

  # limit: whole number, double or integer
  expect_equal(nrow(get_result_table("cd_incidence_rate", limit = 7)), 7)
  expect_equal(nrow(get_result_table("cd_incidence_rate", limit = 7L)), 7)
  expect_equal(nrow(get_result_table("cg_cohort_count", limit = 1000)), 17)

  # all three together
  all3 <- get_result_table("cd_incidence_rate", columns = c("cohort_id", "gender", "incidence_rate"),
                           filter = "cohort_id = 1 AND gender = 'Female'", limit = 3)
  expect_named(all3, c("cohort_id", "gender", "incidence_rate"))
  expect_equal(nrow(all3), 3)
  expect_equal(plain(all3), plain(head(want[, c("cohort_id", "gender", "incidence_rate")], 3)))
})

test_that("get_result_table(): zero matching rows gives an empty tibble with the selected columns", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  x <- get_result_table("cd_incidence_rate", columns = c("cohort_id", "gender", "incidence_rate"),
                        filter = "cohort_id = -999")
  expect_s3_class(x, "tbl_df")
  expect_equal(nrow(x), 0L)
  expect_named(x, c("cohort_id", "gender", "incidence_rate"))
  expect_type(x$cohort_id, "integer")
  expect_type(x$incidence_rate, "double")
  # a table that is empty to begin with keeps all its columns
  tb <- list_result_tables()
  empty <- tb$table[tb$rows == 0L][1]
  e <- get_result_table(empty)
  expect_equal(nrow(e), 0L)
  expect_gt(ncol(e), 0)
  # no filter, no columns, but limit: still a tibble
  expect_equal(nrow(get_result_table("cg_cohort_count", filter = "1 = 0")), 0L)
})

test_that("get_result_table(): unknown table and columns name what was given and where to look", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  e <- err_of(get_result_table("cg_cohort_cuont"))
  expect_match(conditionMessage(e), "cg_cohort_cuont", fixed = TRUE)
  expect_match(conditionMessage(e), "see list_result_tables()", fixed = TRUE)

  e <- err_of(get_result_table("cg_cohort_count", columns = c("cohort_id", "cohort_idd")))
  expect_match(conditionMessage(e), "cohort_idd", fixed = TRUE)
  expect_no_match(conditionMessage(e), "\"cohort_id\"", fixed = TRUE)   # only the unknown one is named
  expect_match(conditionMessage(e), "see describe_result_table(\"cg_cohort_count\")", fixed = TRUE)

  e <- err_of(get_result_table("cg_cohort_count", columns = c("aaa", "cohort_id", "bbb")))
  expect_match(conditionMessage(e), "aaa", fixed = TRUE)
  expect_match(conditionMessage(e), "bbb", fixed = TRUE)
  expect_match(conditionMessage(e), "see describe_result_table(\"cg_cohort_count\")", fixed = TRUE)

  # table names are exact: nothing is guessed or matched loosely
  expect_error(get_result_table("CG_COHORT_COUNT"), "see list_result_tables()", fixed = TRUE)
  expect_error(get_result_table("cg_cohort_count "), "see list_result_tables()", fixed = TRUE)
})

test_that("get_result_table(): `table` must be a single string", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  for (bad in list(NULL, NA, NA_character_, 1, TRUE, c("cg_cohort_count", "cd_incidence_rate"),
                   character(0), "")) {
    expect_error(get_result_table(bad), "`table` must be a single table name", fixed = TRUE)
  }
})

test_that("get_result_table(): `limit` must be a positive whole number", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  for (bad in list(0, -1, -5L, 1.5, NA, NA_integer_, NA_real_, "5", c(1, 2), Inf, NaN, TRUE,
                   integer(0), list(3))) {
    expect_error(get_result_table("cg_cohort_count", limit = bad), LIMIT_MSG, fixed = TRUE,
                 info = deparse(bad))
  }
  # and describe_result_table's sample is not affected by it
  expect_equal(nrow(get_result_table("cg_cohort_count", limit = 1)), 1)
})

test_that("get_result_table(): `columns` must be a non-empty character vector without duplicates", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  msg <- "`columns` must be a character vector of column names"
  for (bad in list(1, TRUE, NA, NA_character_, character(0), c("cohort_id", NA), "", list("cohort_id"))) {
    expect_error(get_result_table("cg_cohort_count", columns = bad), msg, fixed = TRUE,
                 info = deparse(bad))
  }
  e <- err_of(get_result_table("cg_cohort_count", columns = c("cohort_id", "cohort_id")))
  expect_match(conditionMessage(e), "duplicate", fixed = TRUE)
  expect_match(conditionMessage(e), "cohort_id", fixed = TRUE)
})

test_that("get_result_table(): `filter` must be a single non-empty string", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  for (bad in list("", "   ", "\n", NA, NA_character_, 1, TRUE, c("a = 1", "b = 2"), character(0), list("a = 1"))) {
    expect_error(get_result_table("cg_cohort_count", filter = bad), FILTER_MSG, fixed = TRUE,
                 info = deparse(bad))
  }
})

test_that("get_result_table(): a bad filter is reported by the database, with the table name, and the session survives", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  e <- err_of(get_result_table("cg_cohort_count", filter = "no_such_column = 1"))
  expect_match(conditionMessage(e), "cg_cohort_count", fixed = TRUE)
  expect_match(conditionMessage(e), "no_such_column", fixed = TRUE)   # the database's own message
  e <- err_of(get_result_table("cg_cohort_count", filter = "cohort_id = = 1"))
  expect_match(conditionMessage(e), "cg_cohort_count", fixed = TRUE)
  # the failed statement does not leave the connection in a failed transaction
  expect_equal(nrow(get_result_table("cg_cohort_count")), 17L)
  expect_equal(nrow(query_result("SELECT * FROM cg_cohort_count")), 17L)
})

test_that("get_result_table(): identifiers are checked against the catalogue and quoted", {
  # reserved words, mixed case, spaces and a double quote in the names
  build <- function(con) {
    DBI::dbExecute(con, 'CREATE TABLE "select" ("from" INTEGER, "Mixed Case" VARCHAR, "a""b" DOUBLE)')
    DBI::dbExecute(con, "INSERT INTO \"select\" VALUES (1, 'x', 0.5), (2, 'y', 1.5), (3, 'z', NULL)")
    DBI::dbExecute(con, 'CREATE TABLE "my table" (id INTEGER)')
  }
  use_synthetic(build, c("select", "my table"))
  x <- get_result_table("select")
  expect_equal(nrow(x), 3L)
  expect_named(x, c("from", "Mixed Case", "a\"b"))
  y <- get_result_table("select", columns = c("a\"b", "Mixed Case", "from"), filter = "\"from\" >= 2", limit = 1)
  expect_named(y, c("a\"b", "Mixed Case", "from"))
  expect_equal(y$`Mixed Case`, "y")
  expect_equal(nrow(get_result_table("my table")), 0L)
  d <- NULL
  out <- utils::capture.output(d <- describe_result_table("select"))
  expect_equal(d$column, c("from", "Mixed Case", "a\"b"))
  expect_match(paste(out, collapse = "\n"), "Mixed Case", fixed = TRUE)
  # column names are matched ignoring case (table names stay exact); the real name comes back
  expect_named(get_result_table("select", columns = "FROM"), "from")
  expect_error(get_result_table("select", columns = "frm"), "see describe_result_table(\"select\")", fixed = TRUE)
})

test_that("get_result_table(): names that carry SQL are rejected as unknown, nothing is executed", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  n <- row_count("cg_cohort_count")
  before <- DBI::dbListTables(.rD2E_results$con)
  expect_error(get_result_table("cg_cohort_count; DROP TABLE cg_cohort_count"),
               "see list_result_tables()", fixed = TRUE)
  expect_error(get_result_table("cg_cohort_count\" ; DROP TABLE \"cg_cohort_count"),
               "see list_result_tables()", fixed = TRUE)
  expect_error(get_result_table("cg_cohort_count", columns = "cohort_id FROM cg_cohort_count; --"),
               "see describe_result_table(\"cg_cohort_count\")", fixed = TRUE)
  expect_error(describe_result_table("cg_cohort_count; DROP TABLE cg_cohort_count"),
               "see list_result_tables()", fixed = TRUE)
  expect_equal(DBI::dbListTables(.rD2E_results$con), before)
  expect_equal(row_count("cg_cohort_count"), n)
})

test_that("get_result_table(): a filter cannot change or export the loaded result", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  n <- row_count("cg_cohort_count")
  before <- DBI::dbListTables(.rD2E_results$con)
  target <- tempfile("exfil-", fileext = ".csv")
  evil <- c("1 = 1; DROP TABLE cg_cohort_count; --",
            "1 = 1) ; DELETE FROM cg_cohort_count; --",
            "1 = 1) ; CREATE TABLE sneaky AS SELECT 1; --",
            sprintf("1 = 1) ; COPY cg_cohort_count TO '%s'; --", target))
  for (f in evil) try(get_result_table("cg_cohort_count", filter = f), silent = TRUE)
  expect_equal(DBI::dbListTables(.rD2E_results$con), before)
  expect_equal(row_count("cg_cohort_count"), n)
  expect_false(file.exists(target))
})

test_that("get_result_table(): works on the RSQLite fallback too (optional)", {
  skip_if_not_installed("RSQLite")
  use_main(); reset_state()
  old <- options(rD2E.backend = "sqlite"); on.exit(options(old), add = TRUE)
  suppressWarnings(load_quiet(id = "res-zip"))
  x <- get_result_table("cg_cohort_count", columns = c("cohort_id", "cohort_entries"),
                        filter = "cohort_id = 1", limit = 5)
  expect_s3_class(x, "tbl_df")
  expect_named(x, c("cohort_id", "cohort_entries"))
  expect_equal(nrow(x), 1L)
  expect_equal(query_result("SELECT count(*) AS n FROM cg_cohort_count")$n, 17)
  out <- utils::capture.output(cols <- describe_result_table("cg_cohort_count"))
  expect_equal(cols$column, c("database_id", "cohort_id", "cohort_entries", "cohort_subjects"))
  expect_error(query_result("DROP TABLE cg_cohort_count"), "read-only", fixed = TRUE)
  expect_error(get_result_table("nope"), "see list_result_tables()", fixed = TRUE)
})

# ---- query_result() -----------------------------------------------------------------

test_that("query_result(): a join + aggregate across two tables returns a tibble", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  sql <- "
    SELECT g.cohort_id, g.cohort_entries, COUNT(*) AS n_rows, SUM(i.outcomes) AS outcomes
    FROM cg_cohort_count g
    JOIN ci_incidence_summary i ON i.target_cohort_definition_id = g.cohort_id
    GROUP BY g.cohort_id, g.cohort_entries
    ORDER BY g.cohort_id"
  x <- query_result(sql)
  expect_s3_class(x, "tbl_df")
  expect_named(x, c("cohort_id", "cohort_entries", "n_rows", "outcomes"))
  g <- source_csv("cg_cohort_count"); i <- source_csv("ci_incidence_summary")
  m <- merge(g, i, by.x = "cohort_id", by.y = "target_cohort_definition_id")
  want_n <- as.vector(table(m$cohort_id))
  expect_equal(x$cohort_id, sort(unique(m$cohort_id)))
  expect_equal(x$n_rows, want_n)
  expect_equal(x$outcomes, as.vector(tapply(m$outcomes, m$cohort_id, sum)))
  # trailing semicolon, leading comments, parentheses, and the other read statements work
  expect_equal(nrow(query_result("SELECT * FROM cg_cohort_count;")), 17L)
  expect_equal(nrow(query_result("-- all cohorts\nSELECT * FROM cg_cohort_count")), 17L)
  expect_equal(nrow(query_result("/* x */ (SELECT * FROM cg_cohort_count)")), 17L)
  expect_equal(nrow(query_result("  \n\tselect * from cg_cohort_count")), 17L)
  expect_equal(nrow(query_result("WITH a AS (SELECT * FROM cg_cohort_count) SELECT * FROM a")), 17L)
  expect_equal(nrow(query_result("FROM cg_cohort_count")), 17L)
  expect_equal(nrow(query_result("VALUES (1), (2)")), 2L)
  expect_gt(nrow(query_result("DESCRIBE cg_cohort_count")), 0)
  expect_gt(nrow(query_result("SHOW TABLES")), 100)
  expect_gt(nrow(query_result("EXPLAIN SELECT * FROM cg_cohort_count")), 0)
  # (the DuckDB R client warns about its own "0.0%" column while converting SUMMARIZE output)
  expect_gt(nrow(suppressWarnings(query_result("SUMMARIZE cg_cohort_count"))), 0)
  # semicolons and keywords inside strings and quoted names are just text
  expect_equal(query_result("SELECT 'a; DROP TABLE cg_cohort_count' AS s, 1 AS \"drop\"")$s,
               "a; DROP TABLE cg_cohort_count")
  expect_equal(row_count("cg_cohort_count"), 17L)
})

test_that("query_result(): large integers come back as plain numbers (no bit64/raw)", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  x <- query_result("
    SELECT COUNT(*) AS n,
           SUM(cohort_entries) AS total,
           CAST(cohort_entries AS BIGINT) AS big,
           CAST(cohort_entries AS HUGEINT) AS huge,
           CAST(cohort_entries AS UBIGINT) AS ubig,
           CAST(cohort_entries AS SMALLINT) AS small,
           cohort_entries AS int
    FROM cg_cohort_count GROUP BY cohort_entries")
  for (col in c("n", "total", "big", "huge", "ubig")) {
    v <- x[[col]]
    expect_true(is.numeric(v), info = col)
    expect_false(inherits(v, "integer64"), info = col)
    expect_false(is.raw(v), info = col)
    expect_type(v, "double")
    expect_false(isS4(v)); expect_null(attr(v, "class"))
  }
  expect_type(x$int, "integer")
  # numbers work with arithmetic and with base/dplyr verbs
  tot <- query_result("SELECT SUM(cohort_entries) AS total FROM cg_cohort_count")$total
  expect_equal(tot, sum(source_csv("cg_cohort_count")$cohort_entries))
  expect_equal(tot * 2 + 1, 2 * sum(source_csv("cg_cohort_count")$cohort_entries) + 1)
  expect_equal(query_result("SELECT COUNT(*) AS n FROM cd_incidence_rate")$n, 20574)
  expect_true(is.finite(mean(x$huge)))
  skip_if_not_installed("dplyr")
  expect_equal(dplyr::summarise(x, s = sum(big))$s, sum(x$big))
  expect_equal(dplyr::arrange(x, dplyr::desc(huge))$huge, sort(x$huge, decreasing = TRUE))
})

test_that("a connection that returns integer64 still gives plain numbers", {
  skip_if_not_installed("bit64")
  v <- bit64::as.integer64(c(1, 2, 3))
  df <- data.frame(a = 1:3)
  df$b <- v
  out <- .rD2E_as_tibble(df)
  expect_s3_class(out, "tbl_df")
  expect_type(out$b, "double")
  expect_false(inherits(out$b, "integer64"))
  expect_equal(out$b, c(1, 2, 3))
  expect_type(out$a, "integer")
  # unchanged when there is nothing to convert
  expect_equal(.rD2E_as_tibble(data.frame(a = 1:2, b = c("x", "y")))$b, c("x", "y"))
})

test_that("query_result(): common SQL types map to sensible R types", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  x <- query_result("SELECT 1 AS i, 2.5 AS d, 'x' AS s, TRUE AS b, DATE '2020-01-02' AS dt,
                            TIMESTAMP '2020-01-02 03:04:05' AS ts, 1.25::DECIMAL(10,2) AS dec,
                            3::TINYINT AS tiny")
  expect_equal(vapply(x, function(c) class(c)[1], ""),
               c(i = "integer", d = "numeric", s = "character", b = "logical", dt = "Date",
                 ts = "POSIXct", dec = "numeric", tiny = "integer"))
  expect_equal(x$dt, as.Date("2020-01-02"))
  expect_equal(x$dec, 1.25)
})

test_that("query_result(): duplicate column names of a join are made unique, not an error", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  x <- query_result("SELECT 1 AS id, 2 AS id, 3 AS other")
  expect_named(x, c("id", "id_1", "other"))
})

test_that("query_result(): zero rows keep the column names", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  x <- query_result("SELECT cohort_id, cohort_entries FROM cg_cohort_count WHERE cohort_id < 0")
  expect_s3_class(x, "tbl_df")
  expect_equal(nrow(x), 0L)
  expect_named(x, c("cohort_id", "cohort_entries"))
})

test_that("query_result(): database errors are passed through prefixed `query_result:`", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  e <- err_of(query_result("SELECT * FROM no_such_table"))
  expect_match(conditionMessage(e), "^query_result: ")
  expect_match(conditionMessage(e), "no_such_table", fixed = TRUE)    # the database's message
  e <- err_of(query_result("SELEC 1"))
  expect_match(conditionMessage(e), "^query_result: ")
  e <- err_of(query_result("SELECT nope FROM cg_cohort_count"))
  expect_match(conditionMessage(e), "^query_result: ")
  expect_match(conditionMessage(e), "nope", fixed = TRUE)
  # the session survives each failure
  expect_equal(nrow(query_result("SELECT * FROM cg_cohort_count")), 17L)
})

test_that("query_result(): `sql` must be a single non-empty string", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  for (bad in list(NULL, NA, NA_character_, 1, "", "  ", ";", c("SELECT 1", "SELECT 2"), list("SELECT 1"))) {
    expect_error(query_result(bad), "`sql` must be a single non-empty SQL string", fixed = TRUE,
                 info = deparse(bad))
  }
})

test_that("query_result(): only one read-only statement is run; the loaded result is never changed", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  con <- .rD2E_results$con
  n <- row_count("cg_cohort_count")
  before <- DBI::dbListTables(con)
  outfile <- tempfile("exfil-", fileext = ".csv")
  outdir <- tempfile("exfil-dir-")
  newdb <- tempfile("new-", fileext = ".db")

  stmts <- c(
    "CREATE TABLE sneaky (a INTEGER)",
    "CREATE OR REPLACE TABLE cg_cohort_count AS SELECT 1 AS x",
    "CREATE VIEW v AS SELECT 1",
    "INSERT INTO cg_cohort_count VALUES ('x', 99, 1, 1)",
    "UPDATE cg_cohort_count SET cohort_entries = 0",
    "DELETE FROM cg_cohort_count",
    "DROP TABLE cg_cohort_count",
    "drop table cg_cohort_count",
    "TRUNCATE cg_cohort_count",
    "ALTER TABLE cg_cohort_count ADD COLUMN z INTEGER",
    sprintf("ATTACH '%s' AS other", newdb),
    sprintf("COPY cg_cohort_count TO '%s'", outfile),
    sprintf("COPY (SELECT 1) TO '%s'", outfile),
    sprintf("EXPORT DATABASE '%s'", outdir),
    "IMPORT DATABASE '/nowhere'",
    "SET memory_limit = '1MB'",
    "PRAGMA enable_profiling",
    "INSTALL httpfs",
    "LOAD httpfs",
    "CALL pragma_version()",
    "VACUUM",
    "BEGIN TRANSACTION",
    "COMMIT",
    "ROLLBACK",
    "CHECKPOINT",
    "-- looks harmless\nDROP TABLE cg_cohort_count",
    "/* harmless */ DROP TABLE cg_cohort_count",
    "  \n\t DROP TABLE cg_cohort_count",
    "SELECT 1; DROP TABLE cg_cohort_count",
    "SELECT 1; SELECT 2",
    "SELECT 1;; DROP TABLE cg_cohort_count",
    "SELECT 1; /* c */ DELETE FROM cg_cohort_count",
    "WITH c AS (SELECT 'x', 5, 5, 5) INSERT INTO cg_cohort_count SELECT * FROM c",
    "WITH c AS (SELECT 1) DELETE FROM cg_cohort_count",
    "WITH c AS (SELECT 1) DROP TABLE cg_cohort_count",
    "EXPLAIN ANALYZE INSERT INTO cg_cohort_count VALUES ('x', 99, 1, 1)")
  for (s in stmts) {
    e <- tryCatch({ query_result(s); NULL }, error = function(e) e)
    expect_false(is.null(e), info = paste("must be refused:", s))
    if (!is.null(e)) expect_match(conditionMessage(e), "^query_result: ", info = s)
  }
  # refused statements that look like writes say why
  e <- err_of(query_result("DROP TABLE cg_cohort_count"))
  expect_match(conditionMessage(e), "read-only", fixed = TRUE)
  e <- err_of(query_result("SELECT 1; SELECT 2"))
  expect_match(conditionMessage(e), "one statement", fixed = TRUE)

  # nothing changed, nothing written, nothing left open
  expect_true(DBI::dbIsValid(con))
  expect_equal(DBI::dbListTables(con), before)
  expect_equal(row_count("cg_cohort_count"), n)
  expect_equal(query_result("SELECT sum(cohort_entries) AS s FROM cg_cohort_count")$s,
               sum(source_csv("cg_cohort_count")$cohort_entries))
  expect_false(file.exists(outfile)); expect_false(dir.exists(outdir)); expect_false(file.exists(newdb))
  expect_equal(nrow(get_result_table("cg_cohort_count")), 17L)
})

test_that("the in-memory result survives a write that gets past the statement check", {
  # Defence in depth: query_result() runs inside a transaction that is always rolled back, so
  # even a data-modifying statement that the keyword check lets through cannot persist. This
  # calls the runner directly, bypassing the check.
  use_main(); reset_state(); load_quiet(id = "res-zip")
  n <- row_count("cg_cohort_count")
  for (s in c("DELETE FROM cg_cohort_count", "DROP TABLE cg_cohort_count",
              "CREATE TABLE sneaky AS SELECT 1", "INSERT INTO cg_cohort_count VALUES ('x', 9, 9, 9)")) {
    suppressWarnings(try(.rD2E_run_read(.rD2E_results$con, s), silent = TRUE))
  }
  expect_equal(row_count("cg_cohort_count"), n)
  expect_false("sneaky" %in% DBI::dbListTables(.rD2E_results$con))
})

# ---- S1: the read-only guarantee ------------------------------------------------------
# A statement that gets past the text check and ends the transaction (COMMIT) used to make
# the rollback a no-op and the write permanent. Now: (a) the check understands every string
# form DuckDB has, so a second statement cannot hide, for `filter` as well as `sql`; (b) a
# transaction that was ended behind our back is detected, the in-memory copy is dropped and
# the user is told to load again.

untouched <- function() {
  expect_equal(row_count("cg_cohort_count"), 17L)
  expect_true("cg_cohort_count" %in% DBI::dbListTables(.rD2E_results$con))
}

test_that("get_result_table(): a filter cannot end the statement, so COMMIT / DELETE / DROP never run", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  hostile <- c(
    "1 = 1\n); DELETE FROM cg_cohort_count; COMMIT; SELECT (1",
    "1 = 1); DROP TABLE cg_cohort_count; COMMIT; SELECT (1 = 1",
    "1 = 1); COMMIT; DELETE FROM cg_cohort_count; BEGIN; SELECT (1 = 1",
    "1 = 1); ROLLBACK; DELETE FROM cg_cohort_count; SELECT (1 = 1",
    "1 = 1); END; DELETE FROM cg_cohort_count; SELECT (1 = 1",
    "1 = 1) ; /* c */ DELETE FROM cg_cohort_count",
    "cohort_id = $$ ' $$ ); DELETE FROM cg_cohort_count; COMMIT; SELECT ( 1 = 1 -- '")
  for (f in hostile) {
    e <- tryCatch({ get_result_table("cg_cohort_count", filter = f); NULL }, error = function(e) e)
    expect_false(is.null(e), info = f)
    if (!is.null(e)) expect_match(conditionMessage(e), "single condition", fixed = TRUE, info = f)
    untouched()
  }
  # a ';' inside a string or a comment is fine
  expect_equal(nrow(get_result_table("cg_cohort_count", filter = "database_id = 'a;b'")), 0L)
  expect_equal(nrow(get_result_table("cg_cohort_count", filter = "cohort_id = 1 -- ; not a second statement")), 1L)
  expect_equal(nrow(get_result_table("cg_cohort_count", filter = "database_id <> $$;$$")), 17L)
  untouched()
})

test_that("query_result(): a second statement hidden in a dollar-quoted or E'..' string is seen", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  hidden <- c(
    "SELECT $$ ' $$ ; DELETE FROM cg_cohort_count; COMMIT; -- '",
    "SELECT $q$ ' $q$ ; DELETE FROM cg_cohort_count; COMMIT; -- '",
    "SELECT E'\\'' ; DELETE FROM cg_cohort_count; COMMIT; --'",
    "SELECT e'a\\\\' ; DROP TABLE cg_cohort_count; COMMIT; SELECT '",
    "SELECT 1 /* /* nested */ */ ; DROP TABLE cg_cohort_count; COMMIT",
    "SELECT 1 AS a$b$ ; DELETE FROM cg_cohort_count; COMMIT; SELECT 1 AS c$d$",
    "SELECT 1; COMMIT",
    "SELECT 1; DELETE FROM cg_cohort_count; COMMIT")
  for (s in hidden) {
    e <- tryCatch({ query_result(s); NULL }, error = function(e) e)
    expect_false(is.null(e), info = s)
    if (!is.null(e)) expect_match(conditionMessage(e), "one statement", fixed = TRUE, info = s)
    untouched()
  }
  # a statement that is itself transaction control is refused by the first-keyword rule
  for (s in c("COMMIT", "END", "ROLLBACK", "ABORT", "BEGIN", "START TRANSACTION", "SAVEPOINT a",
              "RELEASE a", "CHECKPOINT")) {
    e <- tryCatch({ query_result(s); NULL }, error = function(e) e)
    expect_false(is.null(e), info = s)
    if (!is.null(e)) expect_match(conditionMessage(e), "read-only", fixed = TRUE, info = s)
  }
  untouched()
})

test_that("query_result(): harmless strings that contain ';' or keywords are not refused", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  ok <- list(
    "SELECT $$a;b$$ AS x" = "a;b",
    "SELECT $tag$a;COMMIT;b$tag$ AS x" = "a;COMMIT;b",
    "SELECT E'it\\'s; fine' AS x" = "it's; fine",
    "SELECT 'it\\' AS x" = "it\\",
    "SELECT 'a;b' AS x" = "a;b",
    "SELECT 1 /* a /* nested ; */ ; */ AS x" = NULL,
    "SELECT 1 AS a$$" = NULL,
    "SELECT 1 AS \"a;b\"" = NULL,
    "SELECT 1;" = NULL)
  for (s in names(ok)) {
    x <- tryCatch(query_result(s), error = function(e) e)
    expect_false(inherits(x, "error"), info = paste(s, if (inherits(x, "error")) conditionMessage(x)))
    if (!inherits(x, "error") && !is.null(ok[[s]])) expect_equal(x$x, ok[[s]], info = s)
  }
  untouched()
})

test_that(".rD2E_blank_sql blanks strings, quoted names and comments of every DuckDB form", {
  b <- .rD2E_blank_sql
  sc <- function(x) grepl(";", b(x), fixed = TRUE)
  expect_false(sc("SELECT 'a;b'"))
  expect_false(sc("SELECT 'it''s;'"))
  expect_false(sc("SELECT \"a;b\", \"c\"\"d;\""))
  expect_false(sc("SELECT 1 -- ;\n"))
  expect_false(sc("SELECT 1 /* ; */"))
  expect_false(sc("SELECT 1 /* a /* ; */ ; */"))          # nested comments
  expect_false(sc("SELECT $$;$$"))
  expect_false(sc("SELECT $t$ ; $$ ; $t$"))              # another tag inside is just text
  expect_false(sc("SELECT E'\\';'"))                        # E'\'' ... backslash escapes the quote
  expect_false(sc("SELECT e'a\\\\;'"))                    # e'a\\;' : escaped backslash, then ;
  expect_true(sc("SELECT E'a\\\\'; SELECT 1"))            # E'a\\' closes, then a real ;
  expect_true(sc("SELECT 'a\\'; SELECT 1"))                 # plain strings: backslash is literal
  expect_true(sc("SELECT 1 AS a$b$ ; SELECT 2"))          # $ inside an identifier opens nothing
  expect_true(sc("SELECT 1 AS a$$ ; SELECT 2"))
  expect_true(sc("SELECT $1 ; SELECT 2"))                 # $1 is a parameter, not a quote
  expect_true(sc("SELECT 1 -- c\n; SELECT 2"))            # a comment ends at the newline
  expect_true(sc("SELECT xe'a'; SELECT 1"))               # xe is an identifier, so this is a plain string
  expect_true(sc("SELECT 1; SELECT 2"))
  # unterminated constructs swallow the rest (the database rejects them anyway)
  expect_false(sc("SELECT 'a; SELECT 2"))
  expect_false(sc("SELECT $$ a; SELECT 2"))
  expect_false(sc("SELECT /* a; SELECT 2"))
  # keywords inside strings and comments vanish too
  expect_false(grepl("DELETE", b("SELECT 'DELETE' /* DELETE */ -- DELETE"), fixed = TRUE))
  expect_match(b("SELECT 1"), "SELECT 1", fixed = TRUE)
})

test_that("a statement that ends the transaction behind our back is detected and the copy dropped", {
  # Defence in depth, behind the text check: calls the runner directly, as a statement the
  # check missed would. The write cannot be undone any more, so the in-memory copy is dropped.
  use_main(); reset_state(); load_quiet(id = "res-zip")
  e <- err_of(.rD2E_run_read(.rD2E_results$con,
                             "DELETE FROM cg_cohort_count; COMMIT; SELECT 1 AS one"))
  expect_match(conditionMessage(e), "may have been changed", fixed = TRUE)
  expect_match(conditionMessage(e), "load_result", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)    # the result was dropped
  expect_error(query_result("SELECT 1"), NO_RESULT_MSG, fixed = TRUE)

  # the stored file is untouched: loading again restores everything
  load_quiet(id = "res-zip")
  expect_equal(row_count("cg_cohort_count"), 17L)

  # same when the statement itself fails after the COMMIT
  e <- err_of(.rD2E_run_read(.rD2E_results$con,
                             "DELETE FROM cg_cohort_count; COMMIT; SELECT * FROM no_such_table"))
  expect_match(conditionMessage(e), "may have been changed", fixed = TRUE)
  expect_error(list_result_tables(), NO_RESULT_MSG, fixed = TRUE)

  # an ordinary failing statement keeps its own message and does not drop the result
  load_quiet(id = "res-zip")
  e <- err_of(.rD2E_run_read(.rD2E_results$con, "SELECT * FROM no_such_table"))
  expect_false(grepl("may have been changed", conditionMessage(e), fixed = TRUE))
  expect_equal(row_count("cg_cohort_count"), 17L)
  # a write that stays inside the transaction is simply undone, with no complaint
  suppressWarnings(try(.rD2E_run_read(.rD2E_results$con, "DELETE FROM cg_cohort_count"), silent = TRUE))
  expect_equal(row_count("cg_cohort_count"), 17L)
})

test_that("a failure while building the tibble keeps the helper's prefix (N6)", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  env <- environment(query_result)
  orig <- get(".rD2E_as_tibble", envir = env)
  assign(".rD2E_as_tibble", function(df) stop("boom"), envir = env)
  on.exit(assign(".rD2E_as_tibble", orig, envir = env), add = TRUE)
  expect_error(query_result("SELECT 1 AS a"), "query_result: boom", fixed = TRUE)
  expect_error(get_result_table("cg_cohort_count"), "get_result_table(\"cg_cohort_count\"): boom",
               fixed = TRUE)
})

test_that("the loaded result's connection cannot write files or attach databases", {
  skip_if_not(.rD2E_db_backend() == "duckdb")
  use_main(); reset_state(); load_quiet(id = "res-zip")
  con <- result_connection()
  outfile <- tempfile("exfil-", fileext = ".csv")
  expect_error(DBI::dbExecute(con, sprintf("COPY cg_cohort_count TO '%s'", outfile)))
  expect_error(DBI::dbExecute(con, sprintf("ATTACH '%s' AS other", tempfile(fileext = ".db"))))
  expect_error(DBI::dbGetQuery(con, "SELECT * FROM read_csv('/etc/hosts')"))
  expect_false(file.exists(outfile))
  # the .db format is locked the same way, and its attached file is still readable
  load_quiet(id = "res-db")
  con <- result_connection()
  expect_error(DBI::dbExecute(con, sprintf("COPY cg_cohort_count TO '%s'", outfile)))
  expect_equal(nrow(get_result_table("cg_cohort_count")), 17L)
  load_quiet(id = "res-dbgz")
  expect_equal(nrow(get_result_table("cg_cohort_count")), 17L)
  expect_false(file.exists(outfile))
})

# ---- result_connection() ------------------------------------------------------------

test_that("result_connection(): a valid DBI connection, invalid after the next load_result()", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  con <- result_connection()
  expect_s4_class(con, "DBIConnection")
  expect_true(DBI::dbIsValid(con))
  expect_identical(con, .rD2E_results$con)
  expect_true("cg_cohort_count" %in% DBI::dbListTables(con))
  expect_equal(DBI::dbGetQuery(con, "SELECT count(*) AS n FROM cg_cohort_count")$n, 17)
  # same connection on repeated calls while the same result is loaded
  expect_identical(result_connection(), con)

  load_quiet(id = "res-db")
  expect_false(DBI::dbIsValid(con))
  con2 <- result_connection()
  expect_true(DBI::dbIsValid(con2))
  expect_false(identical(con2, con))
  expect_true("cg_cohort_count" %in% DBI::dbListTables(con2))

  # a connection the user closed by hand is detected, not used
  DBI::dbDisconnect(con2)
  expect_error(result_connection(), NO_RESULT_MSG, fixed = TRUE)
  expect_error(get_result_table("cg_cohort_count"), NO_RESULT_MSG, fixed = TRUE)
})

test_that("result_connection() composes with dplyr when dbplyr is available (optional)", {
  skip_if_not_installed("dbplyr"); skip_if_not_installed("dplyr")
  use_main(); reset_state(); load_quiet(id = "res-zip")
  n <- dplyr::collect(dplyr::count(dplyr::tbl(result_connection(), "cg_cohort_count")))$n
  expect_equal(as.numeric(n), 17)
})

# ---- printing -----------------------------------------------------------------------

test_that("printed tibbles and describe output contain no ANSI escape codes", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  has_ansi <- function(x) any(grepl("\033", x, fixed = TRUE))
  # the check can fail: with colours on, tibble output does carry escapes
  old <- options(cli.num_colors = 256)
  forced <- utils::capture.output(print(tibble::tibble(a = c(1, NA))))
  options(old)
  expect_true(has_ansi(forced))
  expect_equal(getOption("cli.num_colors"), 1)

  expect_false(has_ansi(utils::capture.output(print(get_result_table("cg_cohort_count")))))
  expect_false(has_ansi(utils::capture.output(print(get_result_table("cd_incidence_rate", limit = 30)))))
  expect_false(has_ansi(utils::capture.output(print(list_result_tables()))))
  expect_false(has_ansi(utils::capture.output(print(query_result("SELECT NULL AS n, 1.5 AS x, -1 AS neg")))))
  expect_false(has_ansi(utils::capture.output(describe_result_table("cg_cohort_count"))))
  expect_false(has_ansi(utils::capture.output(describe_result_table("ci_incidence_summary"))))
})

test_that("a long tibble is truncated with a note of how many rows are omitted", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  out <- utils::capture.output(print(get_result_table("cd_incidence_rate")))
  expect_lt(length(out), 30)
  expect_true(any(grepl("20,564 more rows|more rows", out)))
})

test_that("result_connection() is invalid after the loaded result is dropped", {
  use_main(); reset_state(); load_quiet(id = "res-zip")
  con <- result_connection()
  .rD2E_drop_result()
  expect_false(DBI::dbIsValid(con))
  expect_error(result_connection(), NO_RESULT_MSG, fixed = TRUE)
})

# =====================================================================================
# Real-result findings: UPPERCASE columns, empty columns, files with the same name in two
# module folders. The archive mimics the layout of a Strategus run: results/<Module>/*.csv
# plus results/strategus-log.txt.
# =====================================================================================

real_layout_zip <- function() {
  spec <- "table_name,column_name,data_type\nx,a,int\n"
  make_zip(list(
    "results/strategus-log.txt" = "log line\n",
    "results/CohortGeneratorModule/resultsDataModelSpecification.csv" = spec,
    "results/CohortGeneratorModule/cg_cohort_definition.csv" =
      paste0("cohort_definition_id,cohort_name,subset_definition_id\n",
             "2,Target A,\n3,Target B,\n"),
    "results/DatabaseMetaData/resultsDataModelSpecification.csv" = spec,
    "results/DatabaseMetaData/database_meta_data.csv" =
      "database_id,cdm_source_name\n388020256,SynPUF\n",
    "results/CohortIncidenceModule/resultsDataModelSpecification.csv" = spec,
    "results/CohortIncidenceModule/ci_age_group_def.csv" =
      "REF_ID,AGE_GROUP_ID,AGE_GROUP_NAME,MIN_AGE,MAX_AGE\n,,,,\n",
    "results/CohortIncidenceModule/ci_incidence_summary.csv" = paste0(
      "REF_ID,DATABASE_ID,TARGET_COHORT_DEFINITION_ID,TAR_ID,GENDER_NAME,AGE_GROUP_ID,",
      "START_YEAR,INCIDENCE_RATE_P100PY\n",
      "1,388020256,2,1,,,2019,\n",
      "1,388020256,2,1,,,2020,\n",
      "1,388020256,3,1,,,2019,1.5\n",
      "1,388020256,3,1,,,2020,2.5\n")))
}

load_real_layout <- function() {
  dir <- tempfile("lib-real-"); dir.create(dir)
  file.copy(real_layout_zip(), file.path(dir, "real1"))
  use_library(dir, list(list(id = "real1", name = "gusto-like.zip", size = 1, addedAt = 1767225600000)))
  reset_state()
  warn <- NULL
  out <- withCallingHandlers(load_quiet(id = "real1"), warning = function(w) {
    warn <<- c(warn, conditionMessage(w)); invokeRestart("muffleWarning")
  })
  list(result = out$result, warnings = warn)
}

# ---- C: duplicate file names name their folders --------------------------------------------

test_that("files with the same name in two module folders: first kept, the others named with their path", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  r <- load_real_layout()
  CG <- "results/CohortGeneratorModule/resultsDataModelSpecification.csv"
  expect_true("resultsDataModelSpecification" %in% list_result_tables()$table)
  expect_equal(.rD2E_results$tables$rows[.rD2E_results$tables$table == "resultsDataModelSpecification"], 1L)
  sk <- r$result$skipped
  expect_equal(nrow(sk), 2L)
  expect_setequal(sk$file, c("results/DatabaseMetaData/resultsDataModelSpecification.csv",
                             "results/CohortIncidenceModule/resultsDataModelSpecification.csv"))
  expect_true(all(grepl(paste0("same table name as ", CG, ", which was kept"), sk$reason, fixed = TRUE)))
  expect_length(r$warnings, 1L)
  expect_match(r$warnings,
    paste0("results/CohortIncidenceModule/resultsDataModelSpecification.csv (same table name as ",
           CG, ", which was kept)"), fixed = TRUE)
  expect_match(r$warnings,
    paste0("results/DatabaseMetaData/resultsDataModelSpecification.csv (same table name as ",
           CG, ", which was kept)"), fixed = TRUE)
  expect_match(r$warnings, "2 table(s) could not be read and were skipped", fixed = TRUE)
})

test_that("a skipped file at the archive root keeps its plain name in the warning", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  dir <- tempfile("lib-rootskip-"); dir.create(dir)
  file.copy(make_zip(list("good.csv" = "a\n1\n", "broken.csv" = "")), file.path(dir, "p"))
  use_library(dir, list(list(id = "p", name = "p.zip", size = 1, addedAt = 1767225600000)))
  reset_state()
  expect_warning(load_quiet(id = "p"), "broken.csv (", fixed = TRUE)
})

# ---- B: empty columns are never BOOLEAN ---------------------------------------------------

test_that("an all-empty CSV column is never BOOLEAN: schema type when declared, else VARCHAR", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  load_real_layout()
  ty <- column_types(.rD2E_results$con)
  # no column of this archive is BOOLEAN
  expect_false(any(unlist(ty) == "BOOLEAN"))
  # undeclared table (ci_ has no schema file): VARCHAR, all five columns incl. the name
  expect_equal(unname(ty$ci_age_group_def[c("AGE_GROUP_NAME", "AGE_GROUP_ID", "REF_ID")]),
               rep("VARCHAR", 3))
  expect_equal(unname(ty$ci_incidence_summary["AGE_GROUP_ID"]), "VARCHAR")
  expect_equal(unname(ty$ci_incidence_summary["GENDER_NAME"]), "VARCHAR")
  # declared table: cg_cohort_definition.subset_definition_id is bigint in the schema
  expect_equal(unname(ty$cg_cohort_definition["subset_definition_id"]), "INTEGER")
  # columns with values keep their inferred types
  expect_equal(unname(ty$ci_incidence_summary["START_YEAR"]), "INTEGER")
  expect_equal(unname(ty$ci_incidence_summary["INCIDENCE_RATE_P100PY"]), "DOUBLE")
  # database_id declared VARCHAR in the schema (database_meta_data) is aligned
  expect_equal(unname(ty$database_meta_data["database_id"]), "VARCHAR")
  # the values are NULL, and a text comparison on the empty column works
  expect_equal(nrow(get_result_table("ci_age_group_def", filter = "AGE_GROUP_NAME IS NULL")), 1L)
  expect_equal(nrow(get_result_table("ci_incidence_summary", filter = "GENDER_NAME = ''")), 0L)
})

test_that(".rD2E_empty_column maps declared schema types to safe NA columns", {
  expect_identical(.rD2E_empty_column(2, "bigint"), c(NA_integer_, NA_integer_))
  expect_identical(.rD2E_empty_column(1, "int"), NA_integer_)
  expect_identical(.rD2E_empty_column(1, "float"), NA_real_)
  expect_s3_class(.rD2E_empty_column(1, "date"), "Date")
  expect_s3_class(.rD2E_empty_column(1, "timestamp"), "POSIXct")
  expect_identical(.rD2E_empty_column(1, "varchar(20)"), NA_character_)
  expect_identical(.rD2E_empty_column(1, "text"), NA_character_)
  expect_identical(.rD2E_empty_column(1, NA_character_), NA_character_)   # not declared
  expect_identical(.rD2E_empty_column(1, "something-new"), NA_character_)  # unknown type
  expect_length(.rD2E_empty_column(0, "int"), 0L)
})

test_that("header-only CSVs get VARCHAR columns, and a TRUE/FALSE column stays logical", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  dir <- tempfile("lib-hdr-"); dir.create(dir)
  file.copy(make_zip(list("only_header.csv" = "p,q\n", "flags.csv" = "ok,n\nTRUE,1\nFALSE,2\n")),
            file.path(dir, "h"))
  use_library(dir, list(list(id = "h", name = "h.zip", size = 1, addedAt = 1767225600000)))
  reset_state(); load_quiet(id = "h")
  ty <- column_types(.rD2E_results$con)
  expect_equal(unname(ty$only_header), c("VARCHAR", "VARCHAR"))
  expect_equal(unname(ty$flags), c("BOOLEAN", "INTEGER"))
})

test_that("CSV column names are kept as written (no X_ / dot renaming)", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  dir <- tempfile("lib-names-"); dir.create(dir)
  file.copy(make_zip(list("odd.csv" = "my col,_x,START_YEAR\n1,2,3\n")), file.path(dir, "o"))
  use_library(dir, list(list(id = "o", name = "o.zip", size = 1, addedAt = 1767225600000)))
  reset_state(); load_quiet(id = "o")
  expect_named(get_result_table("odd"), c("my col", "_x", "START_YEAR"))
})

test_that("a declared schema column is found whatever the case of the CSV header", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  dir <- tempfile("lib-case-"); dir.create(dir)
  # cg_cohort_count declares database_id as varchar; here the header is upper case
  file.copy(make_zip(list("cg_cohort_count.csv" = "COHORT_ID,DATABASE_ID,COHORT_SUBJECTS\n1,111,5\n")),
            file.path(dir, "c"))
  use_library(dir, list(list(id = "c", name = "c.zip", size = 1, addedAt = 1767225600000)))
  reset_state(); load_quiet(id = "c")
  expect_equal(unname(column_types(.rD2E_results$con)$cg_cohort_count["DATABASE_ID"]), "VARCHAR")
})

# ---- A: column names match ignoring case ------------------------------------------------

test_that("get_result_table(columns=) matches column names ignoring case and returns the real names", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  load_real_layout()
  x <- get_result_table("ci_incidence_summary", columns = c("start_year", "incidence_rate_p100py"))
  expect_named(x, c("START_YEAR", "INCIDENCE_RATE_P100PY"))
  expect_equal(nrow(x), 4L)
  # any case, any order; the result follows the order given
  expect_named(get_result_table("ci_incidence_summary", columns = c("Start_Year", "TAR_ID")),
               c("START_YEAR", "TAR_ID"))
  expect_named(get_result_table("ci_incidence_summary", columns = c("tar_id", "START_YEAR")),
               c("TAR_ID", "START_YEAR"))
  # lower-case table: still works, exact names too
  expect_named(get_result_table("cg_cohort_definition", columns = c("COHORT_NAME", "cohort_definition_id")),
               c("cohort_name", "cohort_definition_id"))
  # the SQL filter was always case-insensitive and still is, together with columns=
  y <- get_result_table("ci_incidence_summary", columns = c("start_year", "incidence_rate_p100py"),
                        filter = "target_cohort_definition_id = 3 AND start_year = 2020")
  expect_equal(y$INCIDENCE_RATE_P100PY, 2.5)
  # NA rates are NA in R
  z <- get_result_table("ci_incidence_summary", columns = "incidence_rate_p100py",
                        filter = "target_cohort_definition_id = 2")
  expect_true(all(is.na(z$INCIDENCE_RATE_P100PY)))
})

test_that("the same column given in two cases is a duplicate", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  load_real_layout()
  e <- err_of(get_result_table("ci_incidence_summary", columns = c("start_year", "START_YEAR")))
  expect_match(conditionMessage(e), "duplicate", fixed = TRUE)
  expect_match(conditionMessage(e), "START_YEAR", fixed = TRUE)
})

test_that("an unknown column still errors, names it and lists the real column names", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  load_real_layout()
  e <- err_of(get_result_table("ci_incidence_summary", columns = c("start_year", "no_such")))
  msg <- conditionMessage(e)
  expect_match(msg, "\"no_such\"", fixed = TRUE)
  expect_match(msg, "see describe_result_table(\"ci_incidence_summary\")", fixed = TRUE)
  expect_match(msg, "START_YEAR", fixed = TRUE)
  expect_match(msg, "INCIDENCE_RATE_P100PY", fixed = TRUE)
  expect_no_match(msg, "\"start_year\"", fixed = TRUE)   # only the unknown one is quoted
})

test_that("columns that differ only by case: exact name wins, any other spelling is ambiguous", {
  # DuckDB and SQLite do not allow two columns whose names differ only by case, so the engine
  # is replaced by a stub for the column list: the rule is still enforced for any other engine.
  build <- function(con) DBI::dbExecute(con, 'CREATE TABLE t ("Total" INTEGER, "total" INTEGER)')
  expect_error(use_synthetic(build, "t"), "already exists")
  use_synthetic(function(con) DBI::dbExecute(con, 'CREATE TABLE t ("Total" INTEGER, "Other" INTEGER)'), "t")
  env <- environment(.rD2E_check_columns)
  real <- get(".rD2E_table_columns", envir = env)
  assign(".rD2E_table_columns", function(table) {
    tibble::tibble(column = c("Total", "total", "Other"), type = rep("INTEGER", 3))
  }, envir = env)
  on.exit(assign(".rD2E_table_columns", real, envir = env), add = TRUE)

  expect_identical(.rD2E_check_columns("t", "total"), "total")             # exact match wins
  expect_identical(.rD2E_check_columns("t", "Total"), "Total")
  expect_identical(.rD2E_check_columns("t", c("OTHER", "total")), c("Other", "total"))
  e <- err_of(.rD2E_check_columns("t", "TOTAL"))
  expect_match(conditionMessage(e), "ambiguous", fixed = TRUE)
  expect_match(conditionMessage(e), "\"Total\"", fixed = TRUE)            # both are named
  expect_match(conditionMessage(e), "\"total\"", fixed = TRUE)
  expect_match(conditionMessage(e), "table \"t\"", fixed = TRUE)
})

test_that("only get_result_table takes column names; describe/query/filter need no change", {
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  load_real_layout()
  expect_equal(names(formals(describe_result_table)), c("table", "n"))
  expect_equal(names(formals(query_result)), "sql")
  # SQL written by the user is matched by the database, ignoring case
  q <- query_result("SELECT start_year, tar_id FROM ci_incidence_summary WHERE target_cohort_definition_id = 3")
  expect_equal(nrow(q), 2L)
  out <- utils::capture.output(describe_result_table("ci_incidence_summary", n = 2))
  expect_true(any(grepl("START_YEAR", out, fixed = TRUE)))
})

