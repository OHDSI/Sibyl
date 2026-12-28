"""The worker must use its installed client, even when launched from the archive."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile


ROOT = Path(__file__).resolve().parents[1]


def test_worker_packages_without_git(tmp_path):
    command = [
        sys.executable, str(ROOT / "build/package.py"), "--worker",
        "--version", "0.2.0", "--output", str(tmp_path),
    ]
    env = {**os.environ, "PATH": ""}
    first = subprocess.check_output(command, cwd=tmp_path, env=env)
    assert first == subprocess.check_output(command, cwd=tmp_path, env=env)
    assert not list(tmp_path.glob("*.tgz"))
    archives = list((tmp_path / "worker").glob("*.tgz"))
    assert len(archives) == 2
    names = set()
    for path in archives:
        with tarfile.open(path) as archive:
            files = set(archive.getnames())
            assert not any("_shared_flow_utils" in item for item in files)
            assert {"package/LICENSE", "package/NOTICE.md", "package/adapters/d2e/__init__.py"} <= files
            manifest = json.load(archive.extractfile("package/package.json"))
            assert manifest["private"] is True
            assert manifest["version"] == "0.2.0"
            assert "_shared_flow_utils" not in manifest["files"]
            group = manifest["trex"]["flow"]
            assert group["workQueue"] == "studies"
            for flow in group["flows"]:
                names.add(flow["name"])
                assert flow["command"] == "/app/run-flow.sh " + manifest["name"]
                module = flow["entrypoint"].rsplit(".", 1)[0]
                assert "package/" + module.replace(".", "/") + ".py" in files
    assert names == {"strategus_plugin", "cohort_generator_plugin", "cohort_discovery_plugin"}
