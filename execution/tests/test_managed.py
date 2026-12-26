import json
import subprocess
import sys
import zipfile
from pathlib import Path
from uuid import uuid4

import jsonschema
import pytest
from managed import flows, serve


def test_study_contract(tmp_path, monkeypatch):
    study = tmp_path / "study.zip"
    spec = '{"modules":[]}'
    args = [study, "study", "v1", flows.digest(spec.encode()), spec]
    with pytest.raises(ValueError, match="environment"):
        flows.write_study(*args, "wrong")
    with pytest.raises(ValueError, match="checksum"):
        flows.write_study(*args[:-1], "{}", "default")
    flows.write_study(*args, "default")
    with zipfile.ZipFile(study) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        for path, checksum in manifest["files"].items():
            assert flows.digest(archive.read(path)) == checksum
    schema = json.loads(
        (
            Path(__file__).resolve().parents[2]
            / "packages/execution-contracts/study.schema.json"
        ).read_text()
    )
    jsonschema.validate(manifest, schema)
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(dict(manifest, schemaVersion="2"), schema)


def test_atomic_result_and_replay(tmp_path, monkeypatch):
    monkeypatch.setenv("SIBYL_SITE_DIR", str(tmp_path))
    monkeypatch.setenv("SIBYL_RESULTS_DIR", str(tmp_path))
    (tmp_path / "site.json").write_text('{"datasetId":"site"}')
    uid = str(uuid4())
    spec = "{}"
    sha = flows.digest(spec.encode())
    calls = []

    def runner(args):
        calls.append(args)
        assert "--network" in args
        with zipfile.ZipFile(args[args.index("--output") + 1], "x") as archive:
            archive.writestr(
                "manifest.json",
                json.dumps(
                    {
                        "studyId": "study",
                        "revision": "v1",
                        "specificationSha256": sha,
                        "runId": uid,
                        "method": "prefect",
                        "status": "completed",
                    }
                ),
            )
            archive.writestr(
                "execution.json",
                json.dumps(
                    {
                        "datasetId": "site",
                        "environmentSha256": flows.digest(flows.LOCK.read_bytes()),
                    }
                ),
            )

    monkeypatch.setattr(flows, "invoke", runner)

    def submit(rev):
        flows.execute.fn(uid, "study", rev, sha, spec, "site", "default", True)

    submit("v1")
    submit("v1")
    with pytest.raises(ValueError, match="identity"):
        submit("v2")
    assert len(calls) == 1
    assert (tmp_path / (uid + ".zip")).stat().st_mode & 0o777 == 0o640


def test_failure_and_timeout(monkeypatch):
    with pytest.raises(RuntimeError, match="SibylRunner failed"):
        flows.invoke([sys.executable, "-c", "raise ValueError('secret')"])
    monkeypatch.setenv("SIBYL_TIMEOUT_SECONDS", "0")
    with pytest.raises(subprocess.TimeoutExpired):
        flows.invoke([sys.executable, "-c", "import time;time.sleep(30)"])


def test_discovery_opt_in(monkeypatch):
    monkeypatch.setenv("SIBYL_WORKLOAD", "discovery")
    monkeypatch.delenv("SIBYL_DISCOVERY_ENABLED", raising=False)
    with pytest.raises(RuntimeError, match="disabled"):
        list(serve.deployments())
