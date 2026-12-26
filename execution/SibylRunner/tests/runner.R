library(SibylRunner)

reject <- function(expr) stopifnot(inherits(try(force(expr), silent = TRUE), "try-error"))
internal <- function(name) getFromNamespace(name, "SibylRunner")
outcomes <- internal("moduleOutcomes")
module <- "CohortGeneratorModule"
passed <- list(moduleName = module, status = "SUCCESS")
stopifnot(outcomes(list(passed), module)[[1]]$status == "completed")
for (failure in c("SKIPPED", "FAILED", "ERROR")) {
  reject(outcomes(list(list(moduleName = module, status = failure)), module))
}
reject(outcomes(list(), module))
reject(outcomes(list(passed, passed), module))
reject(outcomes(list(passed), c(module, "TreatmentPatternsModule")))

site <- list(cdmDatabaseSchema = "cdm", workSchemaPrefix = "test")
schemaRun <- internal("withSchema")
sql <- character()
logSql <- function(query) sql <<- c(sql, query)
first <- schemaRun(site, logSql, identity)
stopifnot(grepl("^test_[a-f0-9]{24}$", first),
          identical(sql, c(paste("CREATE SCHEMA", first), paste("DROP SCHEMA", first, "CASCADE"))))
reject(schemaRun(site, logSql, function(schema) stop("engine error")))
stopifnot(length(sql) == 4, sql[1] != sql[3],
          sql[4] == paste(sub("CREATE", "DROP", sql[3]), "CASCADE"))
reject(schemaRun(site, function(query) { logSql(query); stop("collision") }, identity))
stopifnot(length(sql) == 5)
reject(internal("validateSettings")(list(cdmDatabaseSchema = "cdm", minCellCount = 4, maxCores = 1)))

paths <- internal("safePaths")
for (bad in c("../x", "/x", "dir/../x", "dir\\x", "C:/x", "a//b")) reject(paths(bad))
reject(paths(c("Manifest.json", "manifest.json")))
root <- tempfile()
dir.create(root)
setwd(root)
put <- function(data, path) jsonlite::write_json(data, path, auto_unbox = TRUE)
dir.create("specification")
dir.create("environment")
spec <- "specification/strategus.json"
lock <- "environment/renv.lock"
cohort <- list(cohortId = 1, cohortDefinition = list(PrimaryCriteria = list()))
specData <- list(moduleSpecifications = list(list(module = module)),
                 sharedResources = list(list(cohortDefinitions = list(cohort))))
reject(internal("validateSpec")(c(specData, list(password = "private"))))
bad <- specData
bad$sharedResources[[1]]$cohortDefinitions <- list(cohort, cohort)
reject(internal("validateSpec")(bad))
bad$sharedResources <- list()
reject(internal("validateSpec")(bad))
put(specData, spec)
put(list(R = list(Version = "4.4.3")), lock)
sha <- internal("sha")
identityFields <- list(studyId = "test", revision = "v1", specificationSha256 = sha(spec))
manifest <- c(identityFields, list(schemaVersion = "1.0", name = "test", specification = spec,
              environment = lock, files = structure(list(sha(spec), sha(lock)), names = c(spec, lock))))
put(manifest, "manifest.json")
studyZip <- function(path) zip::zipr(path, c("manifest.json", spec, lock), mode = "mirror")
studyZip("study.zip")
stopifnot(validateStudy("study.zip")$studyId == "test")
reject(internal("verifyRuntime")(root, manifest, list()))
info <- c(identityFields, list(runId = "run", method = "manual", datasetId = "local",
          engine = "Strategus", environmentSha256 = sha(lock),
          startedAt = "2026-01-01T00:00:00Z", completedAt = "2026-01-01T00:00:01Z",
          versions = list(R = "4.4.3", Strategus = "1.4.0"), modules = outcomes(list(passed), module)))
dir.create(file.path("tables", module), recursive = TRUE)
publish <- function(input) packageResults("study.zip", "tables", input, "results.zip")
writeLines("private", "tables/log.txt")
reject(publish(info))
table <- file.path("tables", module, "counts.csv")
writeLines(c("subjects", "100"), table)
for (field in c("studyId", "revision", "specificationSha256", "environmentSha256", "completedAt", "password")) {
  bad <- info
  bad[[field]] <- "other"
  reject(publish(bad))
}
bad <- info
bad$modules[[1]]$status <- "failed"
reject(publish(bad))
stopifnot(!file.exists("results.zip"))
publish(info)
suppressWarnings(reject(publish(info)))
verified <- validateResults("results.zip", "study.zip")
stopifnot(verified$status == "completed", length(verified$files) == 3,
          !any(grepl("log.txt", names(verified$files))))
writeLines("{}", spec)
studyZip("changed.zip")
reject(validateStudy("changed.zip"))
reject(validateResults("results.zip", "changed.zip"))
setwd(tempdir())
unlink(root, recursive = TRUE)
