"""Run against a disposable PostgreSQL instance seeded with the synthetic OMOP data."""

import argparse
import csv
import gzip
import io
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

import duckdb
import psycopg
from fixture import spec

HERE = Path(__file__).resolve().parent
EXECUTION = HERE.parents[1]


def compare(path):
    with zipfile.ZipFile(path) as result:
        execution = json.loads(result.read("execution.json"))
        assert execution["modules"] == [
            {"name": spec["moduleSpecifications"][0]["module"], "status": "completed"}
        ]
        data = result.read("results/CohortGeneratorModule/cg_cohort_count.csv")
        rows = list(csv.DictReader(io.StringIO(data.decode())))
        assert len(rows) == 1
        assert (
            rows[0]["cohort_id"],
            rows[0]["cohort_entries"],
            rows[0]["cohort_subjects"],
        ) == ("1", "100", "100")
        assert not any(n.endswith((".log", ".sql", ".txt")) for n in result.namelist())
        return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument(
        "--seed", action="store_true", help="create cdm in a fresh disposable database"
    )
    parser.add_argument(
        "--save-reference",
        type=Path,
        help="save native R output for container comparison",
    )
    parser.add_argument(
        "--compare",
        type=Path,
        help="an existing result from the same study and database",
    )
    args = parser.parse_args()
    site = json.loads(args.config.read_text())
    assert site["cdmDatabaseSchema"] == "cdm"
    site["driverPath"] = str(Path(site["driverPath"]).resolve())
    # Random prefix lets parallel runs use the same disposable test CDM.
    site["workSchemaPrefix"] = "sbytest" + os.urandom(6).hex()
    conn = psycopg.connect(
        site["connectionString"].removeprefix("jdbc:"),
        user=os.environ[site["userEnv"]],
        password=os.environ[site["passwordEnv"]],
    )
    with conn, tempfile.TemporaryDirectory() as tmp:
        if args.seed:
            conn.execute("CREATE SCHEMA cdm")
            conn.execute("SET LOCAL search_path = cdm")
            conn.execute((EXECUTION / "tests/reference/synthetic.sql").read_text())
            conn.execute((HERE / "metadata.sql").read_text())
            conn.commit()

        def clean():
            assert not conn.execute(
                "SELECT 1 FROM pg_namespace WHERE starts_with(nspname, %s)",
                (site["workSchemaPrefix"],),
            ).fetchone()

        cwd = Path(tmp)
        cli = EXECUTION / "cli/sibyl-runner"

        def run(*cmd):
            subprocess.run(
                cmd, cwd=cwd, check=True, stdout=subprocess.DEVNULL, timeout=180
            )

        (cwd / "site.yml").write_text(json.dumps(site))
        run("python3", HERE / "fixture.py", "study.zip")
        run(cli, "validate", "study.zip")
        run(cli, "check-environment", "study.zip", "--config", "site.yml")
        run("Rscript", "--vanilla", EXECUTION / "cli/run-study.R")
        clean()
        expected = compare(cwd / "results.zip")
        if args.save_reference:
            with (
                args.save_reference.open("xb") as target,
                (cwd / "results.zip").open("rb") as source,
            ):
                shutil.copyfileobj(source, target)
        command = [cli, "run", "study.zip", "--config", "site.yml", "--output"]
        run(*command, "command.zip")
        clean()
        assert expected == compare(cwd / "command.zip")
        run(
            "python3",
            EXECUTION / "tests/reference/compare_archives.py",
            "results.zip",
            "command.zip",
        )
        run(*command, "network.zip", "--network")
        clean()
        with zipfile.ZipFile(cwd / "network.zip") as archive:
            database = cwd / "network.db"
            database.write_bytes(gzip.decompress(archive.read("results/results.db.gz")))
        with duckdb.connect(str(database), read_only=True) as db:
            assert db.execute(
                "SELECT cohort_id, cohort_entries, cohort_subjects FROM cg_cohort_count"
            ).fetchall() == [(1, 100, 100)]
            assert db.execute(
                "SELECT is_subset, subset_definition_id FROM cg_cohort_definition"
            ).fetchall() == [(0, None)]
            assert db.execute(
                "SELECT cdm_version FROM database_meta_data"
            ).fetchall() == [("5.4",)]
        if args.compare:
            run(cli, "validate-results", args.compare.resolve(), "--study", "study.zip")
            assert expected == compare(args.compare)
        site["cdmDatabaseSchema"] = "missing_" + site["workSchemaPrefix"]
        (cwd / "site.yml").write_text(json.dumps(site))
        failed = subprocess.run(
            [*command, "failure.zip"],
            cwd=cwd,
            check=False,
            capture_output=True,
            timeout=180,
        )
        assert failed.returncode and b"Strategus execution failed" in failed.stderr
        assert not (cwd / "failure.zip").exists()
        clean()
        print(
            "100 entries, 100 subjects. Native R and CLI agree. Failed run cleaned up."
        )


if __name__ == "__main__":
    main()
