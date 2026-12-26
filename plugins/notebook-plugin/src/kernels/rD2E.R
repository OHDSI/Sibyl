
# rD2E.R
# WebR-compatible port of the rD2E package
#
# Ported from the rD2E package that shipped with the retired
# enterprise-gateway R kernel.
#
# WebR adaptations:
#   - CirceR (requires Java) -> SQL generation skipped
#   - httr -> replaced with webr::eval_js() + JavaScript fetch()
#   - RJSONIO / jsonlite -> replaced with pure R JSON serializer + JS JSON.parse
#   - ParallelLogger -> replaced with pure R JSON serializer
#   - assertthat -> replaced with base R if/stop
#   - dplyr -> replaced with base R data.frame/rbind

# =============================================================================
# JSON helpers (pure R, no external packages)
# =============================================================================

.rD2E_to_json <- function(x, .depth = 0L) {
  # Guard against cycles (env / refClass embedded in the spec) before R's own
  # "evaluation nested too deeply" error obscures where the cycle started.
  if (.depth > 500L) {
    calls <- sys.calls()
    n <- length(calls)
    tail <- vapply(seq.int(max(1L, n - 6L), n),
                   function(i) substr(paste(deparse(calls[[i]]), collapse = " "), 1, 200),
                   character(1))
    stop(".rD2E_to_json recursion limit exceeded at depth ", .depth,
         " (class=", paste(class(x), collapse = ","), "). Tail calls:\n",
         paste("  -", tail, collapse = "\n"))
  }
  if (is.null(x)) return("null")
  if (length(x) == 0) {
    # empty: list with names -> {}, anything else (incl. logical(0)/character(0)/c()) -> []
    if (is.list(x) && !is.null(names(x))) return("{}")
    return("[]")
  }
  if (is.logical(x) && length(x) == 1) {
    if (is.na(x)) return("null")
    return(if (x) "true" else "false")
  }
  if (is.numeric(x) && length(x) == 1) {
    if (is.na(x)) return("null")
    return(format(x, scientific = FALSE))
  }
  if (is.character(x) && length(x) == 1) {
    if (is.na(x)) return("null")
    s <- x
    s <- gsub("\\", "\\\\", s, fixed = TRUE)
    s <- gsub('"', '\\"', s, fixed = TRUE)
    s <- gsub("\n", "\\n", s, fixed = TRUE)
    s <- gsub("\r", "\\r", s, fixed = TRUE)
    s <- gsub("\t", "\\t", s, fixed = TRUE)
    return(paste0('"', s, '"'))
  }
  # vectors of length > 1
  if (is.atomic(x) && length(x) > 1) {
    items <- vapply(x, function(v) .rD2E_to_json(v, .depth + 1L), character(1), USE.NAMES = FALSE)
    return(paste0("[", paste(items, collapse = ","), "]"))
  }
  # data.frame -> array of objects
  if (is.data.frame(x)) {
    rows <- lapply(seq_len(nrow(x)), function(i) {
      .rD2E_to_json(as.list(x[i, , drop = FALSE]), .depth + 1L)
    })
    return(paste0("[", paste(rows, collapse = ","), "]"))
  }
  # named list -> object, unnamed list -> array
  if (is.list(x)) {
    nms <- names(x)
    if (is.null(nms) || all(nms == "")) {
      items <- vapply(x, function(v) .rD2E_to_json(v, .depth + 1L), character(1), USE.NAMES = FALSE)
      return(paste0("[", paste(items, collapse = ","), "]"))
    } else {
      items <- vapply(seq_along(x), function(i) {
        key <- gsub('"', '\\"', nms[i], fixed = TRUE)
        paste0('"', key, '":', .rD2E_to_json(x[[i]], .depth + 1L))
      }, character(1), USE.NAMES = FALSE)
      # Emit R attributes (e.g. class, fun) as attr_<name> keys so Strategus can
      # reconstruct S3 classes -- matching ParallelLogger::saveSettingsToJson format.
      attribs <- attributes(x)
      attribs[["names"]] <- NULL
      if (length(attribs) > 0) {
        attr_items <- vapply(seq_along(attribs), function(i) {
          key <- gsub('"', '\\"', paste0("attr_", names(attribs)[i]), fixed = TRUE)
          paste0('"', key, '":', .rD2E_to_json(attribs[[i]], .depth + 1L))
        }, character(1), USE.NAMES = FALSE)
        items <- c(items, attr_items)
      }
      return(paste0("{", paste(items, collapse = ","), "}"))
    }
  }
  # fallback
  .rD2E_to_json(as.character(x), .depth + 1L)
}

.rD2E_from_json <- function(text) {
  jsonlite::fromJSON(text, simplifyVector = FALSE)
}

# =============================================================================
# HTTP helpers (webr::eval_js + synchronous XMLHttpRequest)
# =============================================================================

.rD2E_js_escape <- function(s) {
  s <- gsub("\\", "\\\\", s, fixed = TRUE)
  s <- gsub("'", "\\'", s, fixed = TRUE)
  s <- gsub("\n", "\\n", s, fixed = TRUE)
  s <- gsub("\r", "\\r", s, fixed = TRUE)
  s
}

.rD2E_GET <- function(url, headers = list(), optional = FALSE) {
  js_url <- .rD2E_js_escape(url)

  # Build setRequestHeader calls
  header_lines <- ""
  if (length(headers) > 0) {
    header_lines <- paste0(
      vapply(names(headers), function(k) {
        paste0("xhr.setRequestHeader('",
               .rD2E_js_escape(k), "','",
               .rD2E_js_escape(headers[[k]]), "');")
      }, character(1), USE.NAMES = FALSE),
      collapse = ""
    )
  }

  # Store result in globals to avoid returning JS objects from eval_js
  webr::eval_js(paste0(
    "(function(){",
    "var xhr=new XMLHttpRequest();",
    "xhr.open('GET','", js_url, "',false);",
    "xhr.withCredentials=true;",
    header_lines,
    "xhr.send();",
    "globalThis._rD2E_s=xhr.status;",
    "globalThis._rD2E_b=xhr.responseText;",
    "})()"
  ))
  status <- webr::eval_js("globalThis._rD2E_s")
  body <- webr::eval_js("globalThis._rD2E_b")

  if (optional && status == 404) return(list(mode = "legacy"))
  if (status != 200) {
    stop(paste0("HTTP GET failed with status ", status, ": ", body))
  }

  .rD2E_from_json(body)
}

.rD2E_POST <- function(url, headers = list(), body_json = "{}") {
  js_url <- .rD2E_js_escape(url)
  js_body <- .rD2E_js_escape(body_json)

  # Build setRequestHeader calls
  header_lines <- ""
  if (length(headers) > 0) {
    header_lines <- paste0(
      vapply(names(headers), function(k) {
        paste0("xhr.setRequestHeader('",
               .rD2E_js_escape(k), "','",
               .rD2E_js_escape(headers[[k]]), "');")
      }, character(1), USE.NAMES = FALSE),
      collapse = ""
    )
  }

  # Store result in globals to avoid returning JS objects from eval_js
  webr::eval_js(paste0(
    "(function(){",
    "var xhr=new XMLHttpRequest();",
    "xhr.open('POST','", js_url, "',false);",
    "xhr.withCredentials=true;",
    header_lines,
    "xhr.send('", js_body, "');",
    "globalThis._rD2E_s=xhr.status;",
    "globalThis._rD2E_b=xhr.responseText;",
    "})()"
  ))
  status <- webr::eval_js("globalThis._rD2E_s")
  body <- webr::eval_js("globalThis._rD2E_b")

  list(status = status, content = tryCatch(.rD2E_from_json(body), error = function(e) body))
}

# Any-verb request that returns list(status, content) and never stops on an HTTP
# status, so callers can turn 404 / 409 / 401 into friendly messages. Same
# synchronous-XHR pattern as .rD2E_POST. content is the parsed JSON, or the raw
# text when the body is not JSON. body_json = NULL sends no body. A network
# failure (which makes a synchronous XHR throw) comes back as status 0, with the
# error text as content.
.rD2E_request <- function(method, url, headers = list(), body_json = NULL) {
  js_method <- .rD2E_js_escape(method)
  js_url <- .rD2E_js_escape(url)
  js_send <- if (is.null(body_json)) {
    "xhr.send();"
  } else {
    paste0("xhr.send('", .rD2E_js_escape(body_json), "');")
  }

  # Build setRequestHeader calls
  header_lines <- ""
  if (length(headers) > 0) {
    header_lines <- paste0(
      vapply(names(headers), function(k) {
        paste0("xhr.setRequestHeader('",
               .rD2E_js_escape(k), "','",
               .rD2E_js_escape(headers[[k]]), "');")
      }, character(1), USE.NAMES = FALSE),
      collapse = ""
    )
  }

  # Store result in globals to avoid returning JS objects from eval_js
  webr::eval_js(paste0(
    "(function(){",
    "var xhr=new XMLHttpRequest();",
    "xhr.open('", js_method, "','", js_url, "',false);",
    "xhr.withCredentials=true;",
    header_lines,
    "try{", js_send,
    "globalThis._rD2E_s=xhr.status;",
    "globalThis._rD2E_b=xhr.responseText;",
    "}catch(e){globalThis._rD2E_s=0;globalThis._rD2E_b=String(e);}",
    "})()"
  ))
  status <- webr::eval_js("globalThis._rD2E_s")
  body <- webr::eval_js("globalThis._rD2E_b")

  list(status = status, content = tryCatch(.rD2E_from_json(body), error = function(e) body))
}

# =============================================================================
# Internal API helpers
# =============================================================================

.rD2E_getCohortDefinition <- function(cohortId) {
  host <- Sys.getenv("TREX__ENDPOINT_URL")
  auth_token <- Sys.getenv("TREX__AUTHORIZATION_TOKEN")
  url <- paste0(host, "/WebAPI/cohortdefinition/", cohortId)

  .rD2E_GET(url, headers = list(
    Authorization = paste0("Bearer ", auth_token)
  ))
}

.rD2E_getDeployment <- function(deployment_name = "strategus_plugin",
                                 flow_name = "strategus_plugin") {
  host <- Sys.getenv("TREX__ENDPOINT_URL")
  url <- paste0(host, "/prefect/d2e/api/deployments/name/",
                flow_name, "/", deployment_name)
  auth_token <- Sys.getenv("TREX__AUTHORIZATION_TOKEN")

  result <- .rD2E_GET(url, headers = list(
    Authorization = paste0("Bearer ", auth_token)
  ))

  list(
    deploymentId = result$id,
    infrastructureDocId = result$infrastructure_document_id
  )
}

# =============================================================================
# Exported Functions
# =============================================================================

get_cohort_definition_set <- function(cohortIds, generateStats = FALSE) {
  if (length(cohortIds) == 0) {
    stop("Must provide a non-zero length cohortIds vector.")
  }

  cohortDefinitionSet <- data.frame(
    atlasId = integer(),
    cohortId = integer(),
    cohortName = character(),
    sql = character(),
    json = character(),
    logicDescription = character(),
    generateStats = logical(),
    stringsAsFactors = FALSE
  )

  for (i in seq_along(cohortIds)) {
    cohortId <- cohortIds[i]
    message(paste("Fetching cohortId:", cohortId))
    # NOTE: /WebAPI/cohortdefinition/{id} changed format — expression is now a
    # stringified JSON string instead of a parsed JSON object. Normalize so
    # downstream code always sees a JSON string regardless of which format the
    # backend returns.
    object <- .rD2E_getCohortDefinition(cohortId = cohortId)
    expression <- object$expression
    json <- if (is.character(expression) && length(expression) == 1) {
      expression
    } else {
      .rD2E_to_json(expression)
    }

    sql <- ""

    row <- data.frame(
      atlasId = as.integer(cohortId),
      cohortId = as.integer(cohortId),
      cohortName = as.character(object$name),
      sql = sql,
      json = json,
      logicDescription = ifelse(is.null(object$description),
                                 NA_character_,
                                 as.character(object$description)),
      generateStats = as.logical(generateStats),
      stringsAsFactors = FALSE
    )
    cohortDefinitionSet <- rbind(cohortDefinitionSet, row)
  }
  return(cohortDefinitionSet)
}

create_cohort_definition <- function(name, description, cohort_definition) {
  host <- Sys.getenv("TREX__ENDPOINT_URL")
  auth_token <- Sys.getenv("TREX__AUTHORIZATION_TOKEN")
  dataset_id <- Sys.getenv("TREX__DATASET_ID")
  url <- paste0(host, "/d2e-webapi/cohortdefinition/")
  expression <- NULL
  expressionType <- NULL

  if (is.null(name) || name == "") {
    stop("Name must be provided and cannot be empty.")
  }
  if (is.null(description) || description == "") {
    stop("Description must be provided and cannot be empty.")
  }
  if (is.null(cohort_definition) || length(cohort_definition) == 0) {
    stop("Cohort definition must be provided and cannot be empty.")
  }

  if (is.list(cohort_definition)) {
    cohort_definition <- .rD2E_to_json(cohort_definition)
  } else if (!is.character(cohort_definition)) {
    stop("cohort_definition must be a list or a JSON string.")
  }

  cohort_definition_parsed <- .rD2E_from_json(cohort_definition)
  if (!"expression" %in% names(cohort_definition_parsed)) {
    expression <- cohort_definition_parsed
  } else {
    if (is.null(cohort_definition_parsed$expression)) {
      stop("Cohort definition JSON must contain an 'expression' field.")
    }
    expression <- cohort_definition_parsed$expression
  }

  if (!"expressionType" %in% names(cohort_definition_parsed)) {
    expressionType <- "SIMPLE_EXPRESSION"
  } else {
    expressionType <- cohort_definition_parsed$expressionType
  }

  parameters <- list(
    id = 0,
    name = name,
    description = description,
    expression = expression,
    expressionType = expressionType,
    createdBy = NULL,
    createdDate = as.numeric(Sys.time()),
    modifiedBy = NULL,
    modifiedDate = as.numeric(Sys.time()),
    tags = list("created_by_rD2E")
  )

  body <- .rD2E_to_json(parameters)
  result <- .rD2E_POST(
    url,
    headers = list(
      "Content-Type" = "application/json",
      Authorization = paste0("Bearer ", auth_token),
      datasetid = dataset_id
    ),
    body_json = body
  )

  if (result$status != 200) {
    message(paste0("Status code: ", result$status))
    stop(paste0(
      "Error occurred while creating cohort definition for cohort: ", name
    ))
  }
  message(paste0("Cohort definition created successfully with id: ",
                  result$content$id))
  return(result$content)
}

export_study_json <- function(analysisSpecification) {
  .rD2E_to_json(analysisSpecification)
}

run_strategus_flow <- function(analysisSpecification,
                               executionSettings = NULL,
                               options = list(), idempotency_key = NULL) {
  host <- Sys.getenv("TREX__ENDPOINT_URL")
  auth_token <- Sys.getenv("TREX__AUTHORIZATION_TOKEN")
  path <- Sys.getenv("SIBYL_EXECUTION_PATH")
  if (nzchar(path)) {
    headers <- list("Content-Type" = "application/json")
    if (nzchar(auth_token)) headers$Authorization <- paste0("Bearer ", auth_token)
    # Refresh capabilities on every submission, including long-lived WebR sessions.
    mode <- tryCatch(.rD2E_GET(paste0(host, path, "/capabilities"), headers,
                               optional = TRUE)$mode,
                     error = function(e) stop("Cannot check execution support. Sign in again or use export_study_json()."))
    if (identical(mode, "prefect")) {
      if (!is.null(executionSettings) || isTRUE(options$uploadResults) ||
          isTRUE(options$runTable1) || !is.null(options$analysisResultsName))
        stop("Managed runs use local site settings. Export the study for custom execution.")
      if (is.null(options$datasetId) || !nzchar(options$datasetId))
        stop("Select a dataset using create_options(source_token_study_code = ...)")
      if (is.null(idempotency_key)) idempotency_key <- webr::eval_js("crypto.randomUUID()")
      body <- .rD2E_to_json(list(spec = analysisSpecification,
                                 datasetId = options$datasetId,
                                 idempotencyKey = idempotency_key))
      result <- .rD2E_POST(paste0(host, path, "/notebook"), headers, body)
      if (!result$status %in% c(200, 201, 202))
        stop("Managed execution unavailable. Check site access or use export_study_json().")
      return(result$content)
    }
    if (!identical(mode, "legacy")) stop("Execution disabled. Use export_study_json().")
  }
  url <- paste0(host,
                "/jobplugins/prefect/jupyter-kernel/flow-run/strategus")
  json_graph <- list()

  if (!is.null(analysisSpecification)) {
    json_graph$analysisSpecification <- .rD2E_to_json(analysisSpecification)
  }
  if (!is.null(executionSettings)) {
    json_graph$executionSettings <- .rD2E_to_json(executionSettings)
  }
  if (length(options) == 0) {
    stop("options must be provided; use create_options() to build them")
  }

  parameters <- list(
    json_graph = json_graph,
    options = options
  )

  body <- .rD2E_to_json(parameters)
  result <- .rD2E_POST(
    url,
    headers = list(
      "Content-Type" = "application/json",
      Authorization = paste0("Bearer ", auth_token)
    ),
    body_json = body
  )

  if (result$status == 200 || result$status == 201) {
    message(paste0("Strategus flow run triggered successfully with id: ",
                   result$content$flowrunId))
    return(result$content)
  } else {
    stop(paste0("Request failed with status code ", result$status))
  }
}

create_options <- function(token_study_code = "",
                           source_token_study_code,
                           upload_results = FALSE,
                           update_results_schema = TRUE,
                           run_table1 = FALSE,
                           analysis_results_name = NULL) {
  if (!missing(source_token_study_code) &&
      !is.null(source_token_study_code) &&
      nzchar(trimws(as.character(source_token_study_code)))) {
    dataset_id <- as.character(source_token_study_code)
  } else {
    dataset_id <- Sys.getenv("TREX__DATASET_ID")
  }
  options <- list(
    mode = "kernel",
    datasetId = dataset_id,
    uploadResults = upload_results,
    updateResultsSchema = update_results_schema,
    tokenStudyCode = token_study_code,
    runTable1 = run_table1
  )
  # Checked here rather than left to the results API so a bad name fails
  # before the Strategus run, not after it at upload time.
  if (!is.null(analysis_results_name)) {
    if (!is.character(analysis_results_name) ||
        length(analysis_results_name) != 1 ||
        is.na(analysis_results_name)) {
      stop("analysis_results_name must be a single string")
    }
    # Unicode-aware, to match the trim the flow and results API apply.
    analysis_results_name <- trimws(analysis_results_name,
                                    whitespace = "[\\h\\v]")
    # .rD2E_to_json escapes only a few control characters; the rest would
    # produce invalid JSON.
    if (grepl("[[:cntrl:]]", analysis_results_name)) {
      stop("analysis_results_name must not contain control characters")
    }
    if (nchar(analysis_results_name) > 255) {
      stop("analysis_results_name must be at most 255 characters")
    }
    if (nzchar(analysis_results_name)) {
      options$analysisResultsName <- analysis_results_name
    }
  }
  return(options)
}

# =============================================================================
# Flow run helpers (status and cancel)
# =============================================================================

# Accepts a flow run id string, or the list returned by run_strategus_flow()
# (which carries the id as `flowrunId`; `flowRunId` is accepted too).
.rD2E_flow_run_id <- function(x) {
  if (is.list(x)) {
    # exact matching: `$` would also accept a partial name such as `flowrunIdentifier`
    x <- if (!is.null(x[["flowrunId"]])) x[["flowrunId"]] else x[["flowRunId"]]
  }
  if (!is.character(x) || length(x) != 1 || is.na(x) || !nzchar(trimws(x))) {
    stop("flowRunId must be a flow run id or the value returned by run_strategus_flow()",
         call. = FALSE)
  }
  trimws(x)
}

.rD2E_flow_run_url <- function(id, action) {
  host <- Sys.getenv("TREX__ENDPOINT_URL")
  if (!nzchar(host)) {
    stop("TREX__ENDPOINT_URL is not set, so the flow run cannot be reached",
         call. = FALSE)
  }
  host <- sub("/+$", "", host)
  paste0(host, "/jobplugins/prefect/jupyter-kernel/flow-run/",
         utils::URLencode(id, reserved = TRUE), "/", action)
}

# Always stops. Uses the backend `message` when there is one. 400 (bad id) reads
# the validator body {"errors":[{"msg":"..."}]}; status 0 is a network failure.
.rD2E_flow_run_error <- function(status, content) {
  backend_message <- NULL
  if (is.list(content) && is.character(content$message) &&
      length(content$message) == 1 && nzchar(content$message)) {
    backend_message <- content$message
  } else if (is.character(content) && length(content) == 1 && nzchar(trimws(content))) {
    backend_message <- trimws(content)
  }
  code <- paste0(" (status ", status, ")")
  if (status == 401 || status == 403) {
    stop("Your session may have expired, or you do not have permission to do this",
         code, ". Sign in again and re-run the cell.", call. = FALSE)
  }
  if (status == 404) {
    stop("No Strategus flow run with that id was found", code, ".", call. = FALSE)
  }
  if (status == 0) {
    stop("Could not reach the server (network error). Check your connection and re-run the cell.",
         call. = FALSE)
  }
  if (status == 400) {
    # The id validator answers {"errors":[{"msg":"..."}]}
    detail <- tryCatch(content[["errors"]][[1]][["msg"]], error = function(e) NULL)
    detail <- if (is.character(detail) && length(detail) == 1 && nzchar(detail)) {
      paste0(" ", detail)
    } else {
      ""
    }
    stop("The server rejected the id: not a valid flow run id", code, ".", detail,
         call. = FALSE)
  }
  if (is.null(backend_message)) backend_message <- "Request failed"
  stop(backend_message, code, call. = FALSE)
}

# A 200 answer must be a JSON object that carries flowRunId. Anything else (an
# HTML sign-in page, an empty body) means the request did not reach the API.
.rD2E_flow_run_check_body <- function(content) {
  if (!is.list(content) || is.null(content[["flowRunId"]])) {
    stop("Unexpected answer from the server; your session may have expired. ",
         "Sign in again and re-run the cell.", call. = FALSE)
  }
  invisible(content)
}

# ISO 8601 string (UTC, as sent by the backend) -> POSIXct UTC; NA when missing.
# Only Z, +00:00 and -00:00 are read; any other offset gives NA rather than a
# time that is silently wrong.
.rD2E_flow_run_time <- function(x) {
  na_time <- as.POSIXct(NA_real_, origin = "1970-01-01", tz = "UTC")
  if (is.null(x) || !is.character(x) || length(x) != 1 || is.na(x) || !nzchar(x)) {
    return(na_time)
  }
  x <- sub("(Z|[+-]00:?00)$", "", x)
  if (grepl("[+-][0-9]{2}:?[0-9]{2}$", x)) return(na_time)
  as.POSIXct(x, format = "%Y-%m-%dT%H:%M:%OS", tz = "UTC")
}

#' Check the state of a Strategus flow run
#'
#' Prints a short summary and returns the details. When the run is COMPLETED and
#' list_results() is available, the summary points to it for the result.
#'
#' @param flowRunId The flow run id, or the value returned by run_strategus_flow().
#' @return A list with flowRunId, name, state, stateName, message, createdAt,
#'   startTime, endTime and durationSeconds. state is one of SCHEDULED, PENDING,
#'   RUNNING, COMPLETED, FAILED, CRASHED, CANCELLING, CANCELLED, PAUSED. The three
#'   time fields are POSIXct in UTC. Missing values (for example endTime while the
#'   run is still going) are NA, so every field is always present.
get_strategus_flow_status <- function(flowRunId) {
  id <- .rD2E_flow_run_id(flowRunId)
  url <- .rD2E_flow_run_url(id, "status")
  result <- .rD2E_request("GET", url, headers = list(
    Authorization = paste0("Bearer ", Sys.getenv("TREX__AUTHORIZATION_TOKEN"))
  ))
  if (result$status != 200) {
    .rD2E_flow_run_error(result$status, result$content)
  }
  .rD2E_flow_run_check_body(result$content)

  body <- result$content
  text_or_na <- function(x) {
    if (is.null(x) || length(x) != 1 || is.na(x)) NA_character_ else as.character(x)
  }
  status <- list(
    flowRunId = text_or_na(body$flowRunId),
    name = text_or_na(body$name),
    state = text_or_na(body$state),
    stateName = text_or_na(body$stateName),
    message = text_or_na(body$message),
    createdAt = .rD2E_flow_run_time(body$createdAt),
    startTime = .rD2E_flow_run_time(body$startTime),
    endTime = .rD2E_flow_run_time(body$endTime),
    durationSeconds = if (is.null(body$durationSeconds)) NA_real_
                      else as.numeric(body$durationSeconds)
  )

  show_time <- function(t) {
    if (is.na(t)) "-" else format(t, "%Y-%m-%d %H:%M:%S UTC", tz = "UTC")
  }
  lines <- c(
    paste0("Flow run ", status$flowRunId),
    paste0("  State:    ", status$state),
    if (!is.na(status$message) && nzchar(status$message)) {
      paste0("  Message:  ", status$message)
    },
    paste0("  Started:  ", show_time(status$startTime)),
    paste0("  Ended:    ", show_time(status$endTime)),
    paste0("  Duration: ",
           if (is.na(status$durationSeconds)) "-"
           else sprintf("%.1f seconds", status$durationSeconds))
  )
  if (identical(status$state, "CANCELLING")) {
    lines <- c(lines, "The run is being cancelled.")
  }
  if (identical(status$state, "COMPLETED") && exists("list_results", mode = "function")) {
    lines <- c(lines, "Use list_results() to find the result.")
  }
  message(paste(lines, collapse = "\n"))

  status
}

#' Cancel a Strategus flow run
#'
#' Asks the backend to stop the run. A run that has not started yet is cancelled
#' at once. A run that is going is first set to CANCELLING and can take up to a
#' minute to stop; use get_strategus_flow_status() to check. A run that already
#' finished (COMPLETED, FAILED, CRASHED or CANCELLED) cannot be cancelled and the
#' backend message says why.
#'
#' @param flowRunId The flow run id, or the value returned by run_strategus_flow().
#' @return The backend answer (flowRunId, state and status), invisibly. state is
#'   CANCELLING or CANCELLED.
cancel_strategus_flow <- function(flowRunId) {
  id <- .rD2E_flow_run_id(flowRunId)
  url <- .rD2E_flow_run_url(id, "cancellation")
  result <- .rD2E_request("POST", url, headers = list(
    Authorization = paste0("Bearer ", Sys.getenv("TREX__AUTHORIZATION_TOKEN"))
  ))
  if (result$status != 200) {
    .rD2E_flow_run_error(result$status, result$content)
  }
  .rD2E_flow_run_check_body(result$content)

  body <- result$content
  # An older backend sends no `state`; its status text says the run is cancelled.
  cancelled <- identical(body[["state"]], "CANCELLED") ||
    (is.null(body[["state"]]) && identical(body[["status"]], "Flow run cancelled"))
  if (cancelled) {
    message(paste0("Flow run ", id, " cancelled"))
  } else {
    message(paste0("Cancellation requested for flow run ", id, ".\n",
                   "The run can take up to a minute to stop. ",
                   "Use get_strategus_flow_status() to check."))
  }
  invisible(body)
}
