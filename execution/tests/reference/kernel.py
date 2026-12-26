"""Replay the D2E kernel's R invocation on the synthetic observation-period fixture.

Set PYTHONPATH to an unpacked flow package or the pinned D2E plugins/flows.
Provide the disposable site's JSON config, study ZIP and manual output ZIP.
"""

import argparse
import csv
import io
import json
import os
import shutil
import tempfile
import uuid
import zipfile
from pathlib import Path

import psycopg
from rpy2 import robjects as ro

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("site", type=Path)
parser.add_argument("study")
parser.add_argument("expected")
parser.add_argument("--original", action="store_true")
args = parser.parse_args()
if args.original:
    from hades.strategus_plugin import nodes
else:
    from flows.strategus_plugin import nodes

site = json.loads(args.site.read_bytes())
assert site["dbms"] == "postgresql" and site["cdmDatabaseSchema"] == "cdm"
nodes.USE_TREX_CONNECTION = False
schema = "reference_" + uuid.uuid4().hex
user = os.environ[site["userEnv"]]
password = os.environ[site["passwordEnv"]]
url = site["connectionString"]
with (
    psycopg.connect(
        url.removeprefix("jdbc:"), user=user, password=password, autocommit=True
    ) as db,
    tempfile.TemporaryDirectory() as tmp,
):
    db.execute("CREATE SCHEMA " + schema)
    try:
        with zipfile.ZipFile(args.study) as archive:
            spec = archive.read("specification/strategus.json").decode()
        with ro.default_converter.context():
            drivers = Path(tmp) / "drivers"
            drivers.mkdir()
            shutil.copyfile(site["driverPath"], drivers / "postgresql-site.jar")
            details = ro.r(
                'function(url,user,password,path) DatabaseConnector::createConnectionDetails(dbms="postgresql",connectionString=url,user=user,password=password,pathToDriver=path)'
            )(url, user, password, str(drivers))
            settings = ro.r("""function(schema, root) Strategus::createCdmExecutionSettings(
                cdmDatabaseSchema="cdm", workDatabaseSchema=schema,
                cohortTableNames=CohortGenerator::getCohortTableNames(cohortTable="cohort"),
                workFolder=file.path(root,"work"),resultsFolder=file.path(root,"results"),
                logFileName=file.path(root,"strategus-log.txt"),
                minCellCount=5L,maxCores=1L,incremental=FALSE)""")(schema, tmp)
            nodes.execute(
                ro.r("ParallelLogger::convertJsonToSettings")(spec), settings, details
            )
        with zipfile.ZipFile(args.expected) as expected:
            for name in expected.namelist():
                if not name.endswith(".csv"):
                    continue
                result = Path(tmp) / name
                actual = list(csv.DictReader(result.open(newline="")))
                baseline = list(
                    csv.DictReader(io.StringIO(expected.read(name).decode()))
                )
                if name.endswith("cg_cohort_generation.csv"):
                    for row in actual + baseline:
                        row.pop("start_time")
                        row.pop("end_time")
                assert actual == baseline, name
                print("Matched", name)
        # Replay the separate D2E generator on the same CDM. Keep its tables
        # isolated from Strategus and use the already prepared connection.
        generator = (
            Path(nodes.__file__).parents[1] / "cohort_generator_plugin/create_cohort.R"
        )
        cohort = json.loads(spec)["sharedResources"][0]["cohortDefinitions"][0]
        target = "generator_" + uuid.uuid4().hex
        db.execute("CREATE SCHEMA " + target)
        try:
            with ro.default_converter.context():
                ro.globalenv["connectionDetails"] = details
                ro.r["source"](str(generator))
                ro.r["create_cohort"](
                    "invisible(NULL)",
                    "invisible(NULL)",
                    cohort["cohortDefinition"],
                    "cdm",
                    "cdm",
                    target,
                    "Observed",
                    1,
                )
            rows = db.execute(
                f"SELECT subject_id FROM {target}.cohort WHERE cohort_definition_id=1 ORDER BY subject_id"
            ).fetchall()
            assert [row[0] for row in rows] == list(range(1, 101))
            print("Matched all 100 synthetic subjects")
        finally:
            db.execute("DROP SCHEMA " + target + " CASCADE")
    finally:
        db.execute("DROP SCHEMA " + schema + " CASCADE")
