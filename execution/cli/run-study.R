# Open this file from the directory containing your reviewed study and site
# file. Set the database credential environment variables outside this script.
study <- "study.zip"
site <- "site.yml"
output <- "results.zip"

SibylRunner::validateStudy(study)
SibylRunner::checkEnvironment(study, site)
SibylRunner::runStudy(study, site, output)
SibylRunner::validateResults(output, study)
