# Also sourced by HADES after it prepares and patches its own settings.
# Preserve the engine's status list for each host's publication checks.
executePrepared <- function(connectionDetails, analysisSpecifications, executionSettings) {
  Strategus::execute(connectionDetails = connectionDetails,
                     analysisSpecifications = analysisSpecifications,
                     executionSettings = executionSettings)
}
