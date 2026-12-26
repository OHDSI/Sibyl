asset <- function(name) system.file(name, package = "SibylRunner", mustWork = TRUE)

validateSettings <- function(settings) {
  schema <- settings$cdmDatabaseSchema
  ensure(scalar(schema) && grepl("^[a-z][a-z0-9_]{0,62}$", schema), "Invalid CDM schema")
  for (key in c("minCellCount", "maxCores")) {
    value <- settings[[key]]
    ensure(is.numeric(value) && length(value) == 1 && is.finite(value) &&
             value == as.integer(value) && value >= if (key == "minCellCount") 5 else 1,
           paste("Invalid", key))
  }
}

siteConfig <- function(path) {
  cfg <- readJson(path)
  validateSettings(cfg)
  ensure(identifier(cfg$datasetId) && identical(cfg$dbms, "postgresql") &&
           scalar(cfg$connectionString) &&
           grepl("^jdbc:postgresql://[A-Za-z0-9_.-]+(:[0-9]+)?/[A-Za-z0-9_.-]+(\\?sslmode=(require|verify-ca|verify-full))?$",
                 cfg$connectionString), "Invalid PostgreSQL site configuration")
  ensure(scalar(cfg$workSchemaPrefix) && grepl("^[a-z][a-z0-9_]{0,30}$", cfg$workSchemaPrefix),
         "Invalid work schema prefix")
  for (key in c("userEnv", "passwordEnv")) {
    ensure(scalar(cfg[[key]]) && grepl("^[A-Za-z_][A-Za-z0-9_]*$", cfg[[key]]),
           "Supply environment variable names for database credentials")
  }
  ensure(!any(c("user", "password", "token") %in% names(cfg)), "Do not store credentials in configuration")
  ensure(scalar(cfg$driverPath) && grepl("\\.jar$", cfg$driverPath) &&
           file.exists(cfg$driverPath) && identical(sha(cfg$driverPath), cfg$driverSha256),
         "Missing or incompatible JDBC driver")
  cfg$driverPath <- normalizePath(cfg$driverPath, mustWork = TRUE)
  jar <- unz(cfg$driverPath, "META-INF/MANIFEST.MF", "rb")
  on.exit(close(jar))
  metadata <- strsplit(rawToChar(readBin(jar, "raw", 65536)), "\r?\n")[[1]]
  version <- sub("^Implementation-Version: ", "", grep("^Implementation-Version: ", metadata, value = TRUE))
  ensure(identifier(version) && any(grepl("PostgreSQL", metadata)), "Expected a versioned PostgreSQL JDBC driver")
  cfg$driverVersion <- version
  cfg
}

modulePackages <- c(
  CohortGeneratorModule = "CohortGenerator", CohortDiagnosticsModule = "CohortDiagnostics",
  CohortIncidenceModule = "CohortIncidence", CharacterizationModule = "Characterization",
  CohortMethodModule = "CohortMethod", SelfControlledCaseSeriesModule = "SelfControlledCaseSeries",
  PatientLevelPredictionModule = "PatientLevelPrediction",
  PatientLevelPredictionValidationModule = "PatientLevelPrediction",
  CohortSurvivalModule = "CohortSurvival", TreatmentPatternsModule = "TreatmentPatterns"
)

javaVersion <- function() {
  executable <- Sys.which("java")
  ensure(nzchar(executable), "Java is unavailable")
  output <- system2(executable, "-version", stdout = TRUE, stderr = TRUE)
  line <- grep('version "', output, value = TRUE)[1]
  sub('.*version "([^"]+)".*', '\\1', line)
}

verifyRuntime <- function(root, manifest, site, network = FALSE) {
  profile <- readJson(asset("environment.json"))
  ensure(identical(manifest$files[[manifest$environment]], profile$renv),
         "Unrecognized environment digest")
  lock <- readJson(file.path(root, manifest$environment))
  modules <- moduleNames(readJson(file.path(root, manifest$specification)))
  ensure(all(modules %in% names(modulePackages)), "Unsupported CDM module")
  arch <- R.version$arch
  ensure(identical(Sys.info()[["sysname"]], "Linux") && arch %in% unlist(profile$architectures),
         "Unsupported runtime platform")
  ensure(identical(as.character(getRversion()), lock$R$Version), "R version differs from the lock")
  java <- javaVersion()
  ensure(identical(sub("-internal$", "", java), profile$java), "Java version differs from the lock")
  packages <- unique(c("Strategus", "DatabaseConnector", "ParallelLogger", "CohortGenerator",
                       "SqlRender", "rJava", "digest", "zip", "jsonlite", if (network) c("DBI", "duckdb"), modulePackages[modules]))
  versions <- list(R = as.character(getRversion()), Java = java, architecture = arch,
                   JDBC = site$driverVersion, driverSha256 = site$driverSha256, SibylRunner = as.character(utils::packageVersion("SibylRunner")))
  for (pkg in packages) {
    installed <- suppressWarnings(utils::packageDescription(pkg))
    expected <- lock$Packages[[pkg]]
    ensure(is.list(installed) && identical(installed$Version, expected$Version) &&
             (is.null(expected$RemoteSha) || identical(installed$RemoteSha, expected$RemoteSha)),
           paste("Missing or incompatible package", pkg))
    versions[[pkg]] <- installed$Version
  }
  versions
}

checkEnvironment <- function(study, config) {
  root <- privateFolder()
  on.exit(unlink(root, recursive = TRUE))
  manifest <- readStudy(study, root)
  verifyRuntime(root, manifest, siteConfig(config))
}
