# Adapted from Data2Evidence 98127fc, plugins/flows/hades/strategus_plugin/nodes.py
# (Apache 2.0). Use the pinned Strategus fork's returned module status list
# rather than interpreting translated log messages.
moduleOutcomes <- function(statuses, modules) {
  actual <- vapply(statuses, function(item) {
    ensure(identical(item$status, "SUCCESS") && scalar(item$moduleName),
           "One or more Strategus modules failed or were skipped")
    item$moduleName
  }, character(1))
  ensure(!anyDuplicated(actual) && setequal(actual, modules), "Missing module execution status")
  unname(lapply(actual, function(name) list(name = name, status = "completed")))
}

executeStudy <- function(specPath, settingsPath, connectionDetails) {
  # The pinned SqlRender fork requires an explicit setting even for native JDBC.
  oldTrex <- Sys.getenv("trex_connection", unset = NA_character_)
  Sys.setenv(trex_connection = "false")
  on.exit(if (is.na(oldTrex)) Sys.unsetenv("trex_connection") else Sys.setenv(trex_connection = oldTrex))
  modules <- moduleNames(readJson(specPath))
  ensure(all(modules %in% names(modulePackages)), "Unsupported CDM module")
  settings <- readJson(settingsPath)
  validateSettings(settings)
  ensure(scalar(settings$workDatabaseSchema) && grepl("^[a-z][a-z0-9_]{0,62}$", settings$workDatabaseSchema) &&
           settings$workDatabaseSchema != settings$cdmDatabaseSchema, "A separate work schema is required")
  ensure(scalar(settings$workFolder) && scalar(settings$resultsFolder) &&
           settings$workFolder != settings$resultsFolder && !file.exists(settings$resultsFolder) &&
           !file.exists(settings$workFolder), "Supply two fresh run directories")
  ensure(dir.create(settings$workFolder, mode = "0700") &&
           dir.create(settings$resultsFolder, mode = "0700"), "Cannot prepare local workspace")
  text <- paste(readLines(specPath, warn = FALSE, encoding = "UTF-8"), collapse = "\n")
  specification <- ParallelLogger::convertJsonToSettings(text)
  execution <- Strategus::createCdmExecutionSettings(
    cdmDatabaseSchema = settings$cdmDatabaseSchema,
    workDatabaseSchema = settings$workDatabaseSchema,
    cohortTableNames = CohortGenerator::getCohortTableNames(cohortTable = "cohort"),
    workFolder = settings$workFolder, resultsFolder = settings$resultsFolder,
    logFileName = file.path(settings$workFolder, "strategus-log.txt"),
    minCellCount = settings$minCellCount, maxCores = settings$maxCores,
    incremental = FALSE
  )
  if ("TreatmentPatternsModule" %in% modules) {
    sys.source(asset("patch_treatment_patterns.R"), envir = new.env(parent = globalenv()))
  }
  status <- executePrepared(connectionDetails, specification, execution)
  moduleOutcomes(status, modules)
}

uniqueId <- function() {
  digest::digest(list(tempfile(), Sys.time(), Sys.getpid()), algo = "sha256")
}

withSchema <- function(site, sql, run) {
  schema <- paste0(site$workSchemaPrefix, "_", substr(uniqueId(), 1, 24))
  ensure(schema != site$cdmDatabaseSchema, "Work and CDM schemas must differ")
  # A collision is a hard failure. Never reuse or drop an existing schema.
  sql(paste("CREATE SCHEMA", schema))
  on.exit(sql(paste("DROP SCHEMA", schema, "CASCADE")))
  run(schema)
}

executeLocal <- function(specPath, site, root) {
  user <- Sys.getenv(site$userEnv)
  password <- Sys.getenv(site$passwordEnv)
  ensure(nzchar(user) && nzchar(password), "Missing database credentials")
  drivers <- file.path(root, "drivers")
  driver <- file.path(drivers, "postgresql-site.jar")
  ensure(dir.create(drivers) && file.copy(site$driverPath, driver), "Cannot stage driver")
  ensure(identical(sha(driver), site$driverSha256),
         "JDBC driver changed")
  details <- DatabaseConnector::createConnectionDetails(
    dbms = site$dbms, connectionString = site$connectionString,
    user = user, password = password, pathToDriver = drivers)
  connection <- DatabaseConnector::connect(details)
  on.exit(DatabaseConnector::disconnect(connection))
  withSchema(site, function(sql) DatabaseConnector::executeSql(connection, sql), function(schema) {
    settings <- site[c("cdmDatabaseSchema", "minCellCount", "maxCores")]
    settings$workDatabaseSchema <- schema
    settings$workFolder <- file.path(root, "work")
    settings$resultsFolder <- file.path(root, "results")
    settingsPath <- file.path(root, "settings.json")
    jsonlite::write_json(settings, settingsPath, auto_unbox = TRUE)
    executeStudy(specPath, settingsPath, details)
  })
}

runStudy <- function(study, config, output, method = "manual", runId = uniqueId(), datasetId = NULL, network = FALSE) {
  ensure(identifier(runId) && scalar(method) && method %in% c("manual", "prefect"), "Invalid run identity")
  ensure(!file.exists(output) && dir.exists(dirname(output)), "Choose a new output path")
  root <- privateFolder()
  on.exit(unlink(root, recursive = TRUE))
  # Keep a stable snapshot through validation, execution and packaging.
  archive <- file.path(root, "study.zip")
  ensure(file.copy(study, archive), "Cannot copy study")
  input <- privateFolder()
  on.exit(unlink(input, recursive = TRUE), add = TRUE)
  manifest <- readStudy(archive, input)
  site <- siteConfig(config)
  ensure(is.null(datasetId) || identical(datasetId, site$datasetId), "Dataset alias mismatch")
  ensure(is.logical(network) && length(network) == 1 && !is.na(network), "Expected network flag")
  versions <- verifyRuntime(input, manifest, site, network)
  info <- c(manifest[identityFields], list(runId = runId, method = method, datasetId = site$datasetId,
             engine = "Strategus", environmentSha256 = manifest$files[[manifest$environment]],
             versions = versions, startedAt = timestamp()))

  # Database drivers and modules can include credentials in errors or SQL logs.
  # Keep diagnostics in the private run directory, never the caller's console.
  output <- file.path(normalizePath(dirname(output), mustWork = TRUE), basename(output))
  old <- setwd(root)
  on.exit(setwd(old), add = TRUE, after = FALSE)
  sink(file.path(root, "console.log"))
  on.exit(sink(), add = TRUE, after = FALSE)
  info$modules <- tryCatch(
    suppressMessages(suppressWarnings(executeLocal(file.path(input, manifest$specification), site, root))),
    error = function(e) stop("Strategus execution failed, results were not published", call. = FALSE))
  info$completedAt <- timestamp()
  results <- file.path(root, "results")
  if (network) {
    modules <- vapply(info$modules, function(m) m$name, character(1))
    results <- tryCatch(suppressMessages(suppressWarnings(networkExport(root, modules))),
                        error = function(e) stop("Network conversion failed, results were not published", call. = FALSE))
  }
  packageResults(archive, results, info, output)
}
