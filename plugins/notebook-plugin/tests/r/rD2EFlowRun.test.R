# Native R tests for the flow run helpers in src/kernels/rD2E.R
# (get_strategus_flow_status, cancel_strategus_flow; issue OHDSI/Data2Evidence#3722).
#
# Run from plugins/notebook-plugin:   Rscript tests/r/rD2EFlowRun.test.R
# (npm script: `npm run test:r`). Exits non-zero when any expectation fails.
#
# Requires: testthat, jsonlite.
#
# The backend is simulated by overriding .rD2E_request with a recording stub, so
# no network (and no WebR) is needed.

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
  cat(sprintf("\nrD2EFlowRun tests: %d passed, %d failed, %d errors, %d skipped (%d test blocks)\n",
              n_pass, n_fail, n_err, n_skip, nrow(df)))
  quit(status = if (n_fail > 0 || n_err > 0) 1L else 0L)
})

library(testthat)

plugin_dir <- Sys.getenv("D2E_PLUGIN_DIR", "")
if (!nzchar(plugin_dir)) plugin_dir <- normalizePath(file.path(getwd(), "..", ".."))

# rD2E.R must source cleanly in native R (its WebR calls only happen inside functions)
source(file.path(plugin_dir, "src", "kernels", "rD2E.R"), local = TRUE)

# ---- stubbed backend -----------------------------------------------------------------
backend <- new.env()
backend$response <- list(status = 200L, content = list())
backend$calls <- list()

.rD2E_request <- function(method, url, headers = list(), body_json = NULL) {
  backend$calls[[length(backend$calls) + 1L]] <- list(
    method = method, url = url, headers = headers, body_json = body_json
  )
  backend$response
}

reply <- function(status, content = list()) {
  backend$calls <- list()
  backend$response <- list(status = status, content = content)
}

last_call <- function() backend$calls[[length(backend$calls)]]

run_id <- "3f2c9a52-6d1e-4c7b-9a39-0d6f4c1b8e21"

status_body <- function(state = "RUNNING", stateName = "Running", message = NULL,
                        startTime = "2026-12-08T10:00:05.123Z",
                        endTime = NULL, durationSeconds = 12.5) {
  list(
    flowRunId = run_id,
    name = "brave-otter",
    state = state,
    stateName = stateName,
    message = message,
    createdAt = "2026-12-08T10:00:00.000Z",
    startTime = startTime,
    endTime = endTime,
    durationSeconds = durationSeconds
  )
}

# Collect the text of every message() raised while running `expr`.
captured_messages <- function(expr) {
  msgs <- character()
  withCallingHandlers(
    expr,
    message = function(m) {
      msgs <<- c(msgs, conditionMessage(m))
      invokeRestart("muffleMessage")
    }
  )
  paste(msgs, collapse = "")
}

setup_env <- function(url = "https://d2e.example.com") {
  Sys.setenv(TREX__ENDPOINT_URL = url, TREX__AUTHORIZATION_TOKEN = "tok-123")
}

# ---- .rD2E_flow_run_id ---------------------------------------------------------------
test_that(".rD2E_flow_run_id accepts a string", {
  expect_identical(.rD2E_flow_run_id(run_id), run_id)
})

test_that(".rD2E_flow_run_id accepts the list returned by run_strategus_flow", {
  expect_identical(.rD2E_flow_run_id(list(flowrunId = run_id)), run_id)
  expect_identical(.rD2E_flow_run_id(list(flowRunId = run_id)), run_id)
})

test_that(".rD2E_flow_run_id rejects anything else with a clear message", {
  msg <- "flowRunId must be a flow run id or the value returned by run_strategus_flow()"
  expect_error(.rD2E_flow_run_id(NULL), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(""), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id("   "), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(NA_character_), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(42), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(c(run_id, run_id)), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(list()), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(list(other = run_id)), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(list(flowrunId = "")), msg, fixed = TRUE)
})

test_that(".rD2E_flow_run_id does not accept partially matching names", {
  msg <- "flowRunId must be a flow run id or the value returned by run_strategus_flow()"
  expect_error(.rD2E_flow_run_id(list(flowrunIdentifier = "x")), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(list(flowRunIdentifier = "x")), msg, fixed = TRUE)
  expect_error(.rD2E_flow_run_id(list(flowrun = "x")), msg, fixed = TRUE)
})

# ---- .rD2E_flow_run_url --------------------------------------------------------------
test_that(".rD2E_flow_run_url builds the URL and trims trailing slashes", {
  setup_env("https://d2e.example.com")
  expect_identical(
    .rD2E_flow_run_url(run_id, "status"),
    paste0("https://d2e.example.com/jobplugins/prefect/jupyter-kernel/flow-run/", run_id, "/status")
  )
  setup_env("https://d2e.example.com//")
  expect_identical(
    .rD2E_flow_run_url(run_id, "cancellation"),
    paste0("https://d2e.example.com/jobplugins/prefect/jupyter-kernel/flow-run/", run_id, "/cancellation")
  )
})

test_that(".rD2E_flow_run_url URL-encodes the id", {
  setup_env()
  url <- .rD2E_flow_run_url("a/b c", "status")
  expect_true(grepl("/flow-run/a%2Fb%20c/status$", url))
})

test_that(".rD2E_flow_run_url stops when the endpoint URL is empty", {
  setup_env("")
  expect_error(.rD2E_flow_run_url(run_id, "status"), "TREX__ENDPOINT_URL")
})

# ---- .rD2E_flow_run_error ------------------------------------------------------------
test_that(".rD2E_flow_run_error uses the backend message and the status code", {
  expect_error(
    .rD2E_flow_run_error(500L, list(message = "Prefect is down")),
    "Prefect is down.*500"
  )
  expect_error(
    .rD2E_flow_run_error(409L, list(message = "Flow run already finished with state COMPLETED")),
    "Flow run already finished with state COMPLETED.*409"
  )
})

test_that(".rD2E_flow_run_error explains 401 and 403", {
  for (code in c(401L, 403L)) {
    expect_error(.rD2E_flow_run_error(code, list()), "session may have expired")
    expect_error(.rD2E_flow_run_error(code, list()), "permission")
    expect_error(.rD2E_flow_run_error(code, list()), as.character(code))
  }
})

test_that(".rD2E_flow_run_error explains 404", {
  expect_error(
    .rD2E_flow_run_error(404L, list(message = "Strategus flow run not found")),
    "No Strategus flow run with that id was found.*404"
  )
})

test_that(".rD2E_flow_run_error explains 400 with the backend validator body shape", {
  # what jsonlite::fromJSON(simplifyVector = FALSE) gives for
  # {"errors":[{"msg":"id must be in UUID format"}]}
  body <- jsonlite::fromJSON('{"errors":[{"msg":"id must be in UUID format"}]}',
                             simplifyVector = FALSE)
  expect_error(.rD2E_flow_run_error(400L, body), "not a valid flow run id")
  expect_error(.rD2E_flow_run_error(400L, body), "id must be in UUID format")
  expect_error(.rD2E_flow_run_error(400L, body), "(status 400)", fixed = TRUE)
})

test_that(".rD2E_flow_run_error explains 400 when the body has no errors list", {
  expect_error(.rD2E_flow_run_error(400L, list()), "not a valid flow run id.*400")
  expect_error(.rD2E_flow_run_error(400L, NULL), "not a valid flow run id.*400")
  expect_error(.rD2E_flow_run_error(400L, list(errors = list())), "not a valid flow run id.*400")
  expect_error(.rD2E_flow_run_error(400L, "<html>Bad Request</html>"), "not a valid flow run id")
})

test_that(".rD2E_flow_run_error explains a network error (status 0)", {
  expect_error(.rD2E_flow_run_error(0L, "NetworkError: failed to fetch"),
               "Could not reach the server (network error)", fixed = TRUE)
  expect_error(.rD2E_flow_run_error(0L, NULL), "Could not reach the server")
  expect_error(.rD2E_flow_run_error(0, ""), "Could not reach the server")
})

test_that(".rD2E_flow_run_error copes with a plain text or empty body", {
  expect_error(.rD2E_flow_run_error(502L, "Bad Gateway"), "Bad Gateway.*502")
  expect_error(.rD2E_flow_run_error(500L, ""), "500")
  expect_error(.rD2E_flow_run_error(500L, NULL), "500")
})

# ---- get_strategus_flow_status -------------------------------------------------------
test_that("get_strategus_flow_status sends GET /status with the bearer token", {
  setup_env()
  reply(200L, status_body())
  suppressMessages(get_strategus_flow_status(run_id))
  call <- last_call()
  expect_identical(call$method, "GET")
  expect_identical(
    call$url,
    paste0("https://d2e.example.com/jobplugins/prefect/jupyter-kernel/flow-run/", run_id, "/status")
  )
  expect_identical(call$headers$Authorization, "Bearer tok-123")
  expect_null(call$body_json)
})

test_that("get_strategus_flow_status handles a trailing slash in the endpoint URL", {
  setup_env("https://d2e.example.com/")
  reply(200L, status_body())
  suppressMessages(get_strategus_flow_status(run_id))
  expect_identical(
    last_call()$url,
    paste0("https://d2e.example.com/jobplugins/prefect/jupyter-kernel/flow-run/", run_id, "/status")
  )
})

test_that("get_strategus_flow_status accepts the list from run_strategus_flow", {
  setup_env()
  reply(200L, status_body())
  suppressMessages(get_strategus_flow_status(list(flowrunId = run_id)))
  expect_true(grepl(paste0("/flow-run/", run_id, "/status$"), last_call()$url))
})

test_that("get_strategus_flow_status rejects a bad id before any request", {
  setup_env()
  reply(200L, status_body())
  expect_error(get_strategus_flow_status(NULL), "flowRunId must be a flow run id")
  expect_length(backend$calls, 0)
})

test_that("get_strategus_flow_status prints a readable summary for a running run", {
  setup_env()
  reply(200L, status_body(state = "RUNNING"))
  out <- captured_messages(get_strategus_flow_status(run_id))
  expect_match(out, run_id, fixed = TRUE)
  expect_match(out, "RUNNING", fixed = TRUE)
  expect_match(out, "2026-12-08 10:00:05", fixed = TRUE)
  expect_match(out, "12.5", fixed = TRUE)
  expect_false(grepl("list_results()", out, fixed = TRUE))
})

test_that("get_strategus_flow_status shows the state message when there is one", {
  setup_env()
  reply(200L, status_body(state = "FAILED", stateName = "Failed",
                          message = "Flow run encountered an exception: boom",
                          endTime = "2026-12-08T10:00:20.000Z"))
  out <- captured_messages(get_strategus_flow_status(run_id))
  expect_match(out, "FAILED", fixed = TRUE)
  expect_match(out, "Flow run encountered an exception: boom", fixed = TRUE)
  expect_match(out, "2026-12-08 10:00:20", fixed = TRUE)
  expect_false(grepl("list_results()", out, fixed = TRUE))
})

# Define / remove a global list_results() for the duration of a test.
with_list_results <- function(defined, code) {
  had <- exists("list_results", envir = globalenv(), inherits = FALSE)
  if (defined) {
    assign("list_results", function(...) NULL, envir = globalenv())
  } else if (had) {
    rm("list_results", envir = globalenv())
  }
  on.exit(if (!defined || !had) {
    if (exists("list_results", envir = globalenv(), inherits = FALSE)) {
      rm("list_results", envir = globalenv())
    }
  })
  force(code)
}

test_that("get_strategus_flow_status points to list_results() when COMPLETED and list_results exists", {
  setup_env()
  reply(200L, status_body(state = "COMPLETED", stateName = "Completed",
                          endTime = "2026-12-08T10:00:20.000Z"))
  out <- with_list_results(TRUE, captured_messages(get_strategus_flow_status(run_id)))
  expect_match(out, "Use list_results() to find the result.", fixed = TRUE)
})

test_that("get_strategus_flow_status does not mention list_results() when it is not defined", {
  setup_env()
  reply(200L, status_body(state = "COMPLETED", stateName = "Completed",
                          endTime = "2026-12-08T10:00:20.000Z"))
  out <- with_list_results(FALSE, captured_messages(get_strategus_flow_status(run_id)))
  expect_match(out, "COMPLETED", fixed = TRUE)
  expect_false(grepl("list_results", out, fixed = TRUE))
})

test_that("get_strategus_flow_status never shows the list_results() hint for other states", {
  setup_env()
  reply(200L, status_body(state = "RUNNING"))
  out <- with_list_results(TRUE, captured_messages(get_strategus_flow_status(run_id)))
  expect_false(grepl("list_results", out, fixed = TRUE))
})

test_that("get_strategus_flow_status prints a note for a CANCELLING run and no results hint", {
  setup_env()
  reply(200L, status_body(state = "CANCELLING", stateName = "Cancelling"))
  out <- with_list_results(TRUE, captured_messages(get_strategus_flow_status(run_id)))
  expect_match(out, "State:    CANCELLING", fixed = TRUE)
  expect_match(out, "The run is being cancelled.", fixed = TRUE)
  expect_false(grepl("list_results", out, fixed = TRUE))
})

test_that("get_strategus_flow_status does not print the cancelling note for other states", {
  setup_env()
  for (st in c("RUNNING", "CANCELLED")) {
    reply(200L, status_body(state = st))
    out <- captured_messages(get_strategus_flow_status(run_id))
    expect_false(grepl("being cancelled", out, fixed = TRUE), info = st)
  }
})

test_that("get_strategus_flow_status prints a summary for a run that has not started", {
  setup_env()
  reply(200L, status_body(state = "SCHEDULED", stateName = "Scheduled",
                          startTime = NULL, endTime = NULL, durationSeconds = NULL))
  out <- captured_messages(get_strategus_flow_status(run_id))
  expect_match(out, "SCHEDULED", fixed = TRUE)
})

test_that("get_strategus_flow_status returns the fields with POSIXct UTC times", {
  setup_env()
  reply(200L, status_body(state = "COMPLETED", stateName = "Completed",
                          message = "All states completed.",
                          endTime = "2026-12-08T10:00:20.500Z", durationSeconds = 15.4))
  res <- suppressMessages(get_strategus_flow_status(run_id))
  expect_type(res, "list")
  expect_identical(res$flowRunId, run_id)
  expect_identical(res$name, "brave-otter")
  expect_identical(res$state, "COMPLETED")
  expect_identical(res$stateName, "Completed")
  expect_identical(res$message, "All states completed.")
  expect_s3_class(res$createdAt, "POSIXct")
  expect_s3_class(res$startTime, "POSIXct")
  expect_s3_class(res$endTime, "POSIXct")
  expect_identical(attr(res$startTime, "tzone"), "UTC")
  expect_identical(format(res$startTime, "%Y-%m-%d %H:%M:%S"), "2026-12-08 10:00:05")
  expect_identical(format(res$endTime, "%Y-%m-%d %H:%M:%S"), "2026-12-08 10:00:20")
  expect_equal(res$durationSeconds, 15.4)
})

test_that("get_strategus_flow_status uses NA for missing values", {
  setup_env()
  reply(200L, status_body(state = "PENDING", stateName = "Pending",
                          startTime = NULL, endTime = NULL, durationSeconds = NULL))
  res <- suppressMessages(get_strategus_flow_status(run_id))
  expect_s3_class(res$startTime, "POSIXct")
  expect_true(is.na(res$startTime))
  expect_s3_class(res$endTime, "POSIXct")
  expect_true(is.na(res$endTime))
  expect_true(is.na(res$message))
  expect_true(is.na(res$durationSeconds))
  # all documented fields stay present, so res$x never silently drops out
  expect_setequal(
    names(res),
    c("flowRunId", "name", "state", "stateName", "message",
      "createdAt", "startTime", "endTime", "durationSeconds")
  )
})

test_that("get_strategus_flow_status turns HTTP errors into friendly messages", {
  setup_env()
  reply(404L, list(message = "Strategus flow run not found"))
  expect_error(get_strategus_flow_status(run_id), "No Strategus flow run with that id was found")
  reply(401L, list())
  expect_error(get_strategus_flow_status(run_id), "session may have expired")
  reply(403L, list(message = "Forbidden"))
  expect_error(get_strategus_flow_status(run_id), "permission")
  reply(500L, list(message = "Prefect is down"))
  expect_error(get_strategus_flow_status(run_id), "Prefect is down")
  reply(400L, jsonlite::fromJSON('{"errors":[{"msg":"id must be in UUID format"}]}',
                                 simplifyVector = FALSE))
  expect_error(get_strategus_flow_status(run_id), "not a valid flow run id")
  expect_error(get_strategus_flow_status(run_id), "id must be in UUID format")
  reply(0L, "NetworkError")
  expect_error(get_strategus_flow_status(run_id), "Could not reach the server")
})

test_that("get_strategus_flow_status stops when the endpoint URL is empty", {
  setup_env("")
  reply(200L, status_body())
  expect_error(get_strategus_flow_status(run_id), "TREX__ENDPOINT_URL")
  expect_length(backend$calls, 0)
})

# ---- cancel_strategus_flow -----------------------------------------------------------
cancelled_body <- list(flowRunId = run_id, state = "CANCELLED", status = "Flow run cancelled")
cancelling_body <- list(flowRunId = run_id, state = "CANCELLING",
                        status = "Flow run cancellation requested")
old_cancelled_body <- list(flowRunId = run_id, status = "Flow run cancelled")

test_that("cancel_strategus_flow sends POST /cancellation with the bearer token", {
  setup_env()
  reply(200L, cancelled_body)
  suppressMessages(cancel_strategus_flow(run_id))
  call <- last_call()
  expect_identical(call$method, "POST")
  expect_identical(
    call$url,
    paste0("https://d2e.example.com/jobplugins/prefect/jupyter-kernel/flow-run/", run_id, "/cancellation")
  )
  expect_identical(call$headers$Authorization, "Bearer tok-123")
})

test_that("cancel_strategus_flow handles a trailing slash and a list id", {
  setup_env("https://d2e.example.com/")
  reply(200L, cancelled_body)
  suppressMessages(cancel_strategus_flow(list(flowrunId = run_id)))
  expect_identical(
    last_call()$url,
    paste0("https://d2e.example.com/jobplugins/prefect/jupyter-kernel/flow-run/", run_id, "/cancellation")
  )
})

test_that("cancel_strategus_flow prints 'cancelled' when the state is CANCELLED", {
  setup_env()
  reply(200L, cancelled_body)
  out <- captured_messages(res <- withVisible(cancel_strategus_flow(run_id)))
  expect_identical(out, paste0("Flow run ", run_id, " cancelled\n"))
  expect_false(res$visible)
  expect_identical(res$value, cancelled_body)
  expect_identical(res$value$state, "CANCELLED")
})

test_that("cancel_strategus_flow says the cancellation was requested when the state is CANCELLING", {
  setup_env()
  reply(200L, cancelling_body)
  out <- captured_messages(res <- withVisible(cancel_strategus_flow(run_id)))
  expect_identical(
    out,
    paste0("Cancellation requested for flow run ", run_id, ".\n",
           "The run can take up to a minute to stop. ",
           "Use get_strategus_flow_status() to check.\n")
  )
  expect_false(grepl("cancelled", out, fixed = TRUE))
  expect_false(res$visible)
  expect_identical(res$value, cancelling_body)
  expect_identical(res$value$state, "CANCELLING")
})

test_that("cancel_strategus_flow reads an old answer without state as cancelled", {
  setup_env()
  reply(200L, old_cancelled_body)
  out <- captured_messages(res <- withVisible(cancel_strategus_flow(run_id)))
  expect_identical(out, paste0("Flow run ", run_id, " cancelled\n"))
  expect_false(res$visible)
  expect_identical(res$value, old_cancelled_body)
})

test_that("cancel_strategus_flow treats an answer without state and with other text as requested", {
  setup_env()
  reply(200L, list(flowRunId = run_id, status = "Something else"))
  out <- captured_messages(cancel_strategus_flow(run_id))
  expect_match(out, "Cancellation requested for flow run", fixed = TRUE)
})

test_that("cancel_strategus_flow shows the backend message on 409", {
  setup_env()
  reply(409L, list(message = "Flow run already finished with state COMPLETED"))
  expect_error(cancel_strategus_flow(run_id),
               "Flow run already finished with state COMPLETED")
  expect_error(cancel_strategus_flow(run_id), "409")
})

test_that("cancel_strategus_flow turns other HTTP errors into friendly messages", {
  setup_env()
  reply(404L, list(message = "Strategus flow run not found"))
  expect_error(cancel_strategus_flow(run_id), "No Strategus flow run with that id was found")
  reply(401L, list())
  expect_error(cancel_strategus_flow(run_id), "session may have expired")
  reply(403L, list())
  expect_error(cancel_strategus_flow(run_id), "permission")
  reply(500L, list(message = "Prefect is down"))
  expect_error(cancel_strategus_flow(run_id), "Prefect is down")
})

test_that("cancel_strategus_flow rejects a bad id and an empty endpoint URL before any request", {
  setup_env()
  reply(200L, list())
  expect_error(cancel_strategus_flow(""), "flowRunId must be a flow run id")
  setup_env("")
  expect_error(cancel_strategus_flow(run_id), "TREX__ENDPOINT_URL")
  expect_length(backend$calls, 0)
})

# ---- 200 with an unexpected body -----------------------------------------------------
test_that("both helpers stop when a 200 answer has an unexpected body", {
  setup_env()
  bodies <- list(
    string = "<html><body>Sign in</body></html>",
    empty_string = "",
    null_content = NULL,
    empty_list = list(),
    list_without_id = list(name = "brave-otter", state = "RUNNING")
  )
  for (nm in names(bodies)) {
    reply(200L, bodies[[nm]])
    expect_error(get_strategus_flow_status(run_id), "Unexpected answer from the server",
                 info = paste("status:", nm))
    reply(200L, bodies[[nm]])
    expect_error(cancel_strategus_flow(run_id), "Unexpected answer from the server",
                 info = paste("cancel:", nm))
  }
})

test_that("cancel_strategus_flow does not print 'cancelled' for an unexpected 200 body", {
  setup_env()
  reply(200L, "<html></html>")
  out <- captured_messages(try(cancel_strategus_flow(run_id), silent = TRUE))
  expect_false(grepl("cancelled", out, fixed = TRUE))
})

# ---- .rD2E_flow_run_time -------------------------------------------------------------
test_that(".rD2E_flow_run_time reads Z and +00:00 timestamps with microseconds", {
  for (x in c("2026-12-08T10:00:05.123456Z", "2026-12-08T10:00:05.123456+00:00",
              "2026-12-08T10:00:05.123456-00:00", "2026-12-08T10:00:05+0000")) {
    t <- .rD2E_flow_run_time(x)
    expect_s3_class(t, "POSIXct")
    expect_identical(format(t, "%Y-%m-%d %H:%M:%S", tz = "UTC"), "2026-12-08 10:00:05", info = x)
  }
})

test_that(".rD2E_flow_run_time returns NA for a non-UTC offset instead of reading it as UTC", {
  for (x in c("2026-12-08T10:00:05+08:00", "2026-12-08T10:00:05.5-05:00",
              "2026-12-08T10:00:05+0530")) {
    t <- .rD2E_flow_run_time(x)
    expect_s3_class(t, "POSIXct")
    expect_true(is.na(t), info = x)
  }
})

test_that(".rD2E_flow_run_time returns NA for missing values", {
  expect_true(is.na(.rD2E_flow_run_time(NULL)))
  expect_true(is.na(.rD2E_flow_run_time("")))
  expect_true(is.na(.rD2E_flow_run_time(NA_character_)))
})
