"""Exercise the R CLI with the repository viewer fixture and a real DuckDB database."""

import gzip
import json
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / "execution/cli/sibyl-runner"


def main(study, original, output):
    output.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        scratch = Path(tmp)
        with zipfile.ZipFile(original) as archive:
            info = json.loads(archive.read("execution.json"))
        # Fixtures exercise transport only. Never re-use production run identities.
        info["runId"] = "fixture"
        (scratch / "execution.json").write_text(json.dumps(info))
        db = scratch / "network.db"
        with duckdb.connect(str(db)) as connection:
            connection.execute(
                "CREATE TABLE cg_cohort_count AS SELECT 1 AS cohort_id, 100 AS cohort_subjects"
            )
        for name in ["results.zip", "results.db.gz"]:
            payload = scratch / "tables" / name
            payload.parent.mkdir(exist_ok=True)
            if name == "results.zip":
                shutil.copyfile(
                    ROOT
                    / "plugins/results-viewer/examples/ohdsi-report-example-results.zip",
                    payload,
                )
            else:
                payload.write_bytes(gzip.compress(db.read_bytes()))
            package = output / ("wrapped-" + name + ".zip")
            subprocess.run(
                [
                    CLI,
                    "package-results",
                    study,
                    "--execution",
                    scratch / "execution.json",
                    "--results",
                    payload.parent,
                    "--output",
                    package,
                ],
                check=True,
                stdout=subprocess.DEVNULL,
            )
            subprocess.run(
                [CLI, "validate-results", package, "--study", study],
                check=True,
                stdout=subprocess.DEVNULL,
            )
            with zipfile.ZipFile(package) as result:
                assert result.read("results/" + name) == payload.read_bytes()
            legacy = subprocess.run(
                [CLI, "validate-results", payload], check=False, capture_output=True
            )
            assert legacy.returncode, "A legacy payload is not a verified execution"
            payload.unlink()
            print("Preserved", name)


if __name__ == "__main__":
    main(*(Path(arg) for arg in sys.argv[1:]))
