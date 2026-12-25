# .isCohortDefinitionSet() requires a data frame with cohortId/cohortName/sql/json columns.
# IDs mirror the target/comparator/outcome cohorts used below (1/2/3); the
# baseline's sharedResources instead embeds real Strategus package OMOP test
# cohorts, so only the shared-resource *shape* (cohortIds + field names) is
# compared, not this synthetic content.
cohortDefinitionSet <- data.frame(
  cohortId = c(1, 2, 3),
  cohortName = c("target", "comparator", "outcome"),
  sql = c("", "", ""),
  json = c("{}", "{}", "{}"),
  stringsAsFactors = FALSE
)
cohortSharedResource <- createCohortSharedResourceSpecifications(cohortDefinitionSet)

cohortGeneratorSpec <- createCohortGeneratorModuleSpecifications(generateStats = TRUE)

cmCovariateSettings <- createDefaultCovariateSettings(addDescendantsToExclude = TRUE)

getDbCmDataArgs <- createGetDbCohortMethodDataArgs(
  covariateSettings = cmCovariateSettings,
  washoutPeriod = 183,
  firstExposureOnly = TRUE,
  removeDuplicateSubjects = "remove all",
  maxCohortSize = 100000
)

createStudyPopArgs <- createCreateStudyPopulationArgs(
  minDaysAtRisk = 1,
  riskWindowStart = 0,
  startAnchor = "cohort start",
  riskWindowEnd = 30,
  endAnchor = "cohort end"
)

fitOutcomeModelArgs <- createFitOutcomeModelArgs(modelType = "cox")

cmAnalysis1 <- createCmAnalysis(
  analysisId = 1,
  description = "No matching, simple outcome model",
  getDbCohortMethodDataArgs = getDbCmDataArgs,
  createStudyPopArgs = createStudyPopArgs,
  fitOutcomeModelArgs = fitOutcomeModelArgs
)

cmAnalysisList <- list(cmAnalysis1)

outcome3 <- createOutcome(outcomeId = 3, outcomeOfInterest = TRUE)

tco1 <- createTargetComparatorOutcomes(
  targetId = 1,
  comparatorId = 2,
  outcomes = list(outcome3),
  excludedCovariateConceptIds = c(1118084, 1124300)
)

targetComparatorOutcomesList <- list(tco1)

cohortMethodSpec <- createCohortMethodModuleSpecifications(
  cmAnalysisList = cmAnalysisList,
  targetComparatorOutcomesList = targetComparatorOutcomesList
)

plpPopulationSettings <- createStudyPopulationSettings(
  startAnchor = "cohort start",
  riskWindowStart = 1,
  endAnchor = "cohort start",
  riskWindowEnd = 365,
  minTimeAtRisk = 1
)

plpCovariateSettings <- createDefaultCovariateSettings()

modelDesign1 <- createModelDesign(
  targetId = 1,
  outcomeId = 3,
  populationSettings = plpPopulationSettings,
  covariateSettings = plpCovariateSettings,
  modelSettings = setLassoLogisticRegression(),
  runCovariateSummary = TRUE
)

modelDesignList <- list(modelDesign1)
plpSpec <- createPatientLevelPredictionModuleSpecifications(modelDesignList = modelDesignList)

spec <- createEmptyAnalysisSpecifications()
spec <- addSharedResources(spec, cohortSharedResource)
spec <- addModuleSpecifications(spec, cohortGeneratorSpec)
spec <- addModuleSpecifications(spec, cohortMethodSpec)
spec <- addModuleSpecifications(spec, plpSpec)

# Strip S3 classes recursively so jsonlite serializes the underlying plain
# lists/data.frames (same as generate-strategus-baseline.R does for the fixture).
stripClasses <- function(x) {
  if (is.data.frame(x)) return(x)
  if (is.list(x)) x <- lapply(x, stripClasses)
  attr(x, "class") <- NULL
  x
}

cat(jsonlite::toJSON(stripClasses(spec), auto_unbox = TRUE, pretty = FALSE, null = "null"))
