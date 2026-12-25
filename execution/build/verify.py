"""Smoke test a staged tarball, using its provisioned Python runtime."""

import importlib
import json
import sys
import tarfile
import tempfile
from pathlib import Path

with tempfile.TemporaryDirectory() as tmp:
    with tarfile.open(sys.argv[1]) as tar:
        tar.extractall(tmp, filter="data")
    root = Path(tmp) / "package"
    sys.path.insert(0, str(root))
    package = json.loads((root / "package.json").read_bytes())
    for deployment in package["trex"]["flow"]["flows"]:
        module, attr = deployment["entrypoint"].rsplit(".", 1)
        function = getattr(importlib.import_module(module), attr)
        assert callable(function)
        assert deployment["command"].split()[-1] == package["name"].split("/")[-1]
        print(deployment["entrypoint"])
    for name in package["files"]:
        assert (root / name).exists(), name
    if "hades" in package["name"]:
        assert (root / "flows/strategus_plugin/patch_treatment_patterns.R").is_file()
        assert (root / "SibylRunner/R/prepared.R").is_file()
