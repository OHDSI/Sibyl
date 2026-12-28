"""Pack the local source once and bind deployment validation to its bytes."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

HERE = Path(__file__).resolve().parent
FLOWS = {
    "sibyl-hades-flow": ["strategus_plugin", "cohort_generator_plugin"],
    "sibyl-cohort-discovery-flow": ["cohort_discovery_plugin"],
}


def pack(version):
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?", version):
        raise ValueError("Expected a package version without a v prefix")
    subprocess.run([
        sys.executable, HERE.parent / "build/package.py", "--worker",
        "--version", version, "--output", HERE,
    ], check=True)
    packages = {}
    artifacts = HERE / "artifacts"
    artifacts.mkdir(exist_ok=True)
    for name, flows in FLOWS.items():
        path = HERE / "worker" / f"{name}-{version}.tgz"
        packages[name] = {
            "flows": flows, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()
        }
        path.replace(artifacts / path.name)
    (HERE / "pins.json").write_text(json.dumps(
        {"version": version, "packages": packages}, indent=2
    ) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    pack(parser.parse_args().version)
