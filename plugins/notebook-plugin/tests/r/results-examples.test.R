# Native R test for the user guide examples (specs/001-notebook-results-exploration,
# task T037, success criterion SC-007).
#
# Extracts the ```r code blocks from docs/user-guide/exploring-results.md (blocks
# fenced as ```r no-test are skipped), runs them in order against the fixtures from
# tests/r/fixtures/build-fixtures.R with a png() device, and fails on any error.
#
# Run from plugins/notebook-plugin:   Rscript tests/r/results-examples.test.R
# (npm script: `npm run test:r`). Exits non-zero when any expectation fails.
#
# Requires: testthat, DBI, duckdb, jsonlite, tibble, ggplot2.
#
# Two substitutions are made before a block runs:
#   - `library(rD2E)` is dropped (the helpers are sourced straight from src/kernels);
#   - the placeholder result name "my-results.zip" becomes the fixture name.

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
  cat(sprintf("\nresults-examples tests: %d passed, %d failed, %d errors, %d skipped (%d test blocks)\n",
              n_pass, n_fail, n_err, n_skip, nrow(df)))
  quit(status = if (n_fail > 0 || n_err > 0) 1L else 0L)
})

library(testthat)

for (loc in c("en_US.UTF-8", "C.UTF-8", "UTF-8")) {
  if (nzchar(suppressWarnings(Sys.setlocale("LC_CTYPE", loc)))) break
}

# ---- locate things ------------------------------------------------------------------
plugin_dir <- Sys.getenv("D2E_PLUGIN_DIR", "")
if (!nzchar(plugin_dir)) plugin_dir <- normalizePath(file.path(getwd(), "..", ".."))
kernels_dir <- file.path(plugin_dir, "src", "kernels")
guide_path <- normalizePath(file.path(plugin_dir, "..", "..", "docs", "user-guide",
                                      "exploring-results.md"), mustWork = FALSE)

source(file.path(plugin_dir, "tests", "r", "fixtures", "build-fixtures.R"), local = TRUE)
source(file.path(kernels_dir, "rD2E.R"), local = TRUE)

# Stubbed backend: answers GET {TREX__ENDPOINT_URL}/strategus/results
backend <- new.env()
backend$response <- list()
.rD2E_GET <- function(url, headers = list()) backend$response
Sys.setenv(TREX__ENDPOINT_URL = "http://host.test", TREX__AUTHORIZATION_TOKEN = "tok-123")

source(file.path(kernels_dir, "rD2EResults.R"), local = TRUE)

# ---- fixtures: one library holding only the reference result, under a unique name ------
fx_dir <- build_fixtures(zip_path = file.path(
  plugin_dir, "..", "results-viewer", "examples", "ohdsi-report-example-results.zip"))
fx_all <- jsonlite::fromJSON(file.path(fx_dir, "results-index.json"), simplifyVector = FALSE)
fx_index <- Filter(function(e) identical(e$id, "res-zip"), fx_all)
fx_index[[1]]$name <- "example.zip"
writeLines(jsonlite::toJSON(fx_index, auto_unbox = TRUE, digits = NA),
           file.path(fx_dir, "results-index.json"))
options(rD2E.results_dir = fx_dir, rD2E.results_index = file.path(fx_dir, "results-index.json"))
backend$response <- lapply(fx_index, function(e) list(
  id = e$id, name = e$name, fileName = "results.zip", fileSize = e$size,
  createdAt = format(as.POSIXct(e$addedAt / 1000, origin = "1970-01-01", tz = "UTC"),
                     "%Y-%m-%dT%H:%M:%S.000Z", tz = "UTC")))

# ---- extract the guide's code blocks -----------------------------------------------------
# Returns a list of list(code =, line =) for every fence whose info string is exactly "r".
extract_r_blocks <- function(path) {
  lines <- readLines(path, warn = FALSE, encoding = "UTF-8")
  blocks <- list()
  in_block <- FALSE
  keep <- FALSE
  start <- 0L
  buf <- character()
  for (i in seq_along(lines)) {
    ln <- lines[i]
    if (!in_block && grepl("^```", ln)) {
      in_block <- TRUE
      keep <- grepl("^```r\\s*$", ln)
      start <- i
      buf <- character()
    } else if (in_block && grepl("^```\\s*$", ln)) {
      if (keep) blocks[[length(blocks) + 1L]] <- list(code = paste(buf, collapse = "\n"), line = start)
      in_block <- FALSE
    } else if (in_block) {
      buf <- c(buf, ln)
    }
  }
  blocks
}

prepare_block <- function(code) {
  code <- gsub("(?m)^\\s*library\\(rD2E\\)\\s*$", "", code, perl = TRUE)
  gsub("my-results.zip", "example.zip", code, fixed = TRUE)
}

# Run one block in `env`, with printed output sent to a throwaway device and file.
run_block <- function(code, env) {
  png_file <- tempfile(fileext = ".png")
  grDevices::png(png_file, width = 600, height = 400)
  on.exit({ grDevices::dev.off(); unlink(png_file) }, add = TRUE)
  utils::capture.output(
    suppressMessages(eval(parse(text = prepare_block(code), keep.source = FALSE), envir = env)))
  invisible(NULL)
}

skip_if_no_guide <- function() {
  if (!file.exists(guide_path)) fail(paste("user guide not found:", guide_path))
}

blocks <- if (file.exists(guide_path)) extract_r_blocks(guide_path) else list()

# ---- tests --------------------------------------------------------------------------------
test_that("the user guide exists and has R examples", {
  skip_if_no_guide()
  expect_gt(length(blocks), 8L)
})

test_that("R-only is stated and every helper has an example", {
  skip_if_no_guide()
  txt <- paste(readLines(guide_path, warn = FALSE, encoding = "UTF-8"), collapse = "\n")
  expect_match(txt, "R cells only", fixed = TRUE)
  code <- paste(vapply(blocks, function(b) b$code, character(1)), collapse = "\n")
  for (fn in c("list_results", "load_result", "list_result_tables", "describe_result_table",
               "get_result_table", "query_result", "result_connection")) {
    expect_match(code, paste0(fn, "("), fixed = TRUE, info = fn)
  }
})

test_that("examples that read tables check them first, and plots are printed", {
  skip_if_no_guide()
  for (b in blocks) {
    info <- sprintf("block at line %d", b$line)
    if (grepl("(get_result_table|describe_result_table|query_result|result_connection)\\(", b$code)) {
      expect_true(grepl("list_result_tables()", b$code, fixed = TRUE), info = info)
      expect_true(grepl("stop(", b$code, fixed = TRUE), info = info)
    }
    if (grepl("ggplot(", b$code, fixed = TRUE)) {
      expect_true(grepl("print(", b$code, fixed = TRUE), info = info)
    }
  }
})

# Run every guide block in order in `env`; one expectation per block
run_guide <- function(env) {
  for (b in blocks) {
    err <- tryCatch({ run_block(b$code, env); NULL }, error = function(e) e)
    expect_null(err, info = sprintf("guide block at line %d failed: %s", b$line,
                                    if (is.null(err)) "" else conditionMessage(err)))
  }
}

test_that("the guide examples run in order against the reference result", {
  skip_if_no_guide()
  if (!requireNamespace("ggplot2", quietly = TRUE)) {
    fail("ggplot2 is required to run the guide examples (install.packages(\"ggplot2\"))")
  }
  .rD2E_drop_result()
  env <- new.env(parent = environment())
  run_guide(env)
  # the worked example left the data behind
  expect_true(is.data.frame(env$cohort_counts) && nrow(env$cohort_counts) > 0)
  expect_true(is.data.frame(env$incidence) && nrow(env$incidence) > 0)
  expect_s3_class(env$cohort_plot, "ggplot")
  expect_s3_class(env$incidence_plot, "ggplot")
  # ids come from the data, not from the guide
  expect_true(env$target_id %in% DBI::dbGetQuery(
    .rD2E_results$con, "SELECT target_cohort_definition_id AS id FROM ci_incidence_summary")$id)
  expect_named(env$incidence, c("start_year", "incidence_rate_p100py"))
  expect_false(anyNA(env$incidence))
  .rD2E_drop_result()
})

test_that("an example stops with a message naming a missing table", {
  skip_if_no_guide()
  .rD2E_drop_result()
  env <- new.env(parent = environment())
  run_block('load_result("my-results.zip")', env)
  target <- Filter(function(b) grepl("ci_incidence_summary", b$code, fixed = TRUE), blocks)
  expect_length(target, 1L)
  broken <- gsub("ci_incidence_summary", "ci_no_such_table", target[[1]]$code, fixed = TRUE)
  err <- tryCatch({ run_block(broken, env); NULL }, error = function(e) e)
  expect_false(is.null(err))
  expect_match(conditionMessage(err), "ci_no_such_table", fixed = TRUE)
  expect_match(conditionMessage(err), "does not have the table", fixed = TRUE)
  .rD2E_drop_result()
})

# ---- the same examples on a result shaped like a real one --------------------------------------
# Real Cohort Incidence tables have UPPERCASE column names, target cohort ids other than 1, and
# incidence rates that are empty for some rows. The variant is the reference archive with:
#   - upper-case headers in every ci_*.csv,
#   - every target_cohort_definition_id of the ci_* tables moved up by one (ids 2 and 3, no 1),
#   - all rates of the lowest target emptied, so the example has to move on to the next one.
make_upper_variant <- function(example_zip) {
  stage <- tempfile("upper-"); dir.create(stage)
  utils::unzip(example_zip, exdir = stage, unzip = "internal")
  for (f in list.files(stage, pattern = "^ci_.*\\.csv$", full.names = TRUE)) {
    d <- utils::read.csv(f, colClasses = "character", na.strings = character(),
                         check.names = FALSE, stringsAsFactors = FALSE)
    if ("target_cohort_definition_id" %in% names(d)) {
      d$target_cohort_definition_id <- as.character(as.integer(d$target_cohort_definition_id) + 1L)
    }
    if (all(c("target_cohort_definition_id", "incidence_rate_p100py") %in% names(d))) {
      d$incidence_rate_p100py[d$target_cohort_definition_id == "2"] <- ""
    }
    names(d) <- toupper(names(d))
    utils::write.csv(d, f, row.names = FALSE)
  }
  zf <- tempfile(fileext = ".zip")
  old <- setwd(stage); on.exit(setwd(old))
  status <- system2("zip", c("-q", shQuote(zf), shQuote(list.files(stage, pattern = "\\.csv$"))))
  if (!identical(status, 0L)) stop("zip failed")
  zf
}

test_that("the guide examples also run on UPPERCASE columns, target ids other than 1 and empty rates", {
  skip_if_no_guide()
  skip_if(Sys.which("zip") == "", "system zip tool not available")
  if (!requireNamespace("ggplot2", quietly = TRUE)) {
    fail("ggplot2 is required to run the guide examples (install.packages(\"ggplot2\"))")
  }
  zf <- make_upper_variant(file.path(plugin_dir, "..", "results-viewer", "examples",
                                     "ohdsi-report-example-results.zip"))
  dir <- tempfile("lib-upper-"); dir.create(dir)
  file.copy(zf, file.path(dir, "res-upper"))
  entry <- list(list(id = "res-upper", name = "example.zip", size = file.size(zf),
                     addedAt = 1767225600000))
  writeLines(jsonlite::toJSON(entry, auto_unbox = TRUE, digits = NA), file.path(dir, "results-index.json"))
  old <- options(rD2E.results_dir = dir, rD2E.results_index = file.path(dir, "results-index.json"))
  old_response <- backend$response
  on.exit({ options(old); backend$response <- old_response }, add = TRUE)
  backend$response <- list(list(id = "res-upper", name = "example.zip", fileName = "results.zip",
                                fileSize = entry[[1]]$size, createdAt = "2026-01-01T00:00:00.000Z"))

  .rD2E_drop_result()
  env <- new.env(parent = environment())
  run_guide(env)

  # the upper-case source really is upper case, and has no target 1
  cols <- DBI::dbGetQuery(.rD2E_results$con, paste(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'ci_incidence_summary'"))$column_name
  expect_true("START_YEAR" %in% cols)
  expect_false("start_year" %in% cols)
  ids <- DBI::dbGetQuery(.rD2E_results$con,
    "SELECT DISTINCT TARGET_COHORT_DEFINITION_ID AS id FROM ci_incidence_summary")$id
  expect_false(1L %in% ids)
  # the example skipped target 2 (no rates) and took target 3
  expect_equal(env$target_id, 3L)
  expect_true(is.data.frame(env$incidence) && nrow(env$incidence) > 0)
  expect_false(anyNA(env$incidence))
  expect_s3_class(env$incidence_plot, "ggplot")
  .rD2E_drop_result()
})

test_that("the incidence example stops with a clear message when every rate is empty", {
  skip_if_no_guide()
  .rD2E_drop_result()
  env <- new.env(parent = environment())
  run_block('load_result("my-results.zip")', env)
  target <- Filter(function(b) grepl("ci_incidence_summary", b$code, fixed = TRUE), blocks)
  # no row can have a rate: the filter that the example builds finds nothing
  broken <- gsub("incidence_rate_p100py IS NOT NULL", "incidence_rate_p100py IS NULL AND 1 = 0",
                 target[[1]]$code, fixed = TRUE)
  expect_false(identical(broken, target[[1]]$code))
  err <- tryCatch({ run_block(broken, env); NULL }, error = function(e) e)
  expect_false(is.null(err))
  expect_match(conditionMessage(err), "No incidence rates were found", fixed = TRUE)
  .rD2E_drop_result()
})
