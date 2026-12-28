"""Run in the candidate image on the isolated synthetic runner network."""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, "/app/sibyl")
from deployment import ARCHIVES, CACHE, HERE, stage

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp) / "package"
    if sys.argv[1:] == ["discovery"]:
        stage("sibyl-cohort-discovery-flow", ARCHIVES, Path(tmp), CACHE)
        subprocess.run([
            root / ".pixi/envs/bunny/bin/python",
            "/repo/execution/tests/reference/relay.py",
        ], env=dict(os.environ, TEST_DISCOVERY_GROUP=str(root / "flows")), check=True)
    else:
        package = "sibyl-hades-flow"
        stage(package, ARCHIVES, Path(tmp), CACHE)
        subprocess.run([
            HERE / "run-studies.sh", package, "python", "-B",
            "/repo/execution/tests/reference/kernel.py", "/site/site.yml",
            "/study/study.zip", "/output/reference.zip",
        ], cwd=root, check=True)
