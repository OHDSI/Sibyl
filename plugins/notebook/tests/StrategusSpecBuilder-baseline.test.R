# Match the native Python checks against the same R-generated fixture.
script <- sub("^--file=", "", grep("^--file=", commandArgs(), value = TRUE)[1])
tests <- dirname(normalizePath(script))
source(file.path(tests, "../src/kernels/webr/StrategusSpecBuilder.R"))
baseline <- jsonlite::read_json(file.path(tests, "fixtures/strategus-baseline.json"))
modules <- Filter(function(m) m$module == "CohortMethodModule", baseline$moduleSpecifications)
expected <- modules[[1]]$settings$cmAnalysisList[[1]]$fitOutcomeModelArgs
actual <- createFitOutcomeModelArgs()
for (key in c("modelType", "stratified", "useCovariates", "inversePtWeighting")) {
  if (!identical(actual[[key]], expected[[key]])) stop("CohortMethod mismatch in ", key)
}
for (key in c("maxIterations", "tolerance", "fold", "seed", "cvRepetitions")) {
  if (!isTRUE(all.equal(actual$control[[key]], expected$control[[key]]))) {
    stop("CohortMethod control mismatch in ", key)
  }
}
stopifnot(isTRUE(all.equal(round(actual$profileBounds, 4), unlist(expected$profileBounds))))
