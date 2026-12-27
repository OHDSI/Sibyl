"""Prepare a private Docker build context. Only replace library version and hashes."""

import hashlib
import json
import re
import shutil
import sys
import tarfile
from pathlib import Path


def prepare(worker, candidate, context):
    pins = json.loads((worker / "pins.json").read_bytes())
    target = context / "artifacts"
    target.mkdir(parents=True)
    versions = set()
    for name, pin in pins["packages"].items():
        (archive,) = candidate.glob(f"{name}-*.tgz")
        with tarfile.open(archive) as package:
            meta = json.load(package.extractfile("package/package.json"))
        version = meta["version"]
        if (
            meta["name"] != name
            or archive.name != f"{name}-{version}.tgz"
            or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z]+\.\d+)?", version)
        ):
            raise ValueError(f"Unexpected package {archive}")
        versions.add(version)
        pin["sha256"] = hashlib.sha256(archive.read_bytes()).hexdigest()
        shutil.copyfile(archive, target / archive.name)
    (pins["version"],) = versions
    (context / "pins.json").write_text(json.dumps(pins, indent=2))
    print(json.dumps(pins, indent=2))


if __name__ == "__main__":
    prepare(*(Path(arg) for arg in sys.argv[1:]))
