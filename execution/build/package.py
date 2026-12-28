"""Create deterministic, installable flow archives without editing D2E."""

import argparse
import gzip
import hashlib
import io
import json
import subprocess
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PIN = json.loads((ROOT / "upstream.json").read_text())["commit"]


def build(group, d2e, output, version, unscoped=False):
    source = ROOT / group
    package = json.loads((source / "package.json").read_bytes())
    short = "sibyl-" + group.replace("_", "-") + "-flow"
    for key in ("scripts", "bugs", "homepage"):
        package.pop(key, None)
    package.update(
        name=short if unscoped else "@ohdsi/" + short,
        version=version,
        repository="https://github.com/OHDSI/Sibyl.git",
    )
    assets = {}
    for flow in package["trex"]["flow"]["flows"]:
        flow["command"] = "/app/run-flow.sh " + short
        plugin = flow["entrypoint"].split(".")[1]
        for path in (source / plugin).rglob("*"):
            if path.is_file() and path.suffix in (".py", ".R", ".json", ".sql"):
                assets["flows/" + str(path.relative_to(source))] = path.read_bytes()
    for item in package["files"]:
        if item not in ("flows", "_shared_flow_utils", "__init__.py"):
            assets[item] = (source / item).read_bytes()
    assets["adapters/d2e/__init__.py"] = (
        ROOT / "adapters/d2e/__init__.py"
    ).read_bytes()
    if group == "hades":
        assets["SibylRunner/R/prepared.R"] = (
            ROOT / "SibylRunner/R/prepared.R"
        ).read_bytes()
    if d2e is None:
        # The process worker installs the base image's wheel in its own
        # interpreter. A local _shared_flow_utils would shadow that install.
        package["private"] = True
        assets["__init__.py"] = b""
        assets["LICENSE"] = (ROOT.parent / "LICENSE").read_bytes()
    else:
        archive = subprocess.check_output(
            [
                "git",
                "-C",
                d2e,
                "archive",
                PIN,
                "LICENSE",
                "plugins/flows/__init__.py",
                "plugins/flows/_shared_flow_utils",
            ]
        )
        with tarfile.open(fileobj=io.BytesIO(archive)) as original:
            for member in original:
                if member.isfile():
                    assets[member.name.removeprefix("plugins/flows/")] = (
                        original.extractfile(member).read()
                    )
    assets["NOTICE.md"] = (ROOT / "NOTICE.md").read_bytes()
    package["files"] = sorted({key.split("/")[0] for key in assets})
    assets["package.json"] = json.dumps(package, indent=2).encode()
    path = output / f"{short}-{version}.tgz"
    with (
        path.open("wb") as f,
        gzip.GzipFile(filename="", fileobj=f, mode="wb", mtime=0) as compressed,
        tarfile.open(fileobj=compressed, mode="w") as tar,
    ):
        for name, content in sorted(assets.items()):
            entry = tarfile.TarInfo("package/" + name)
            entry.size = len(content)
            entry.mode = 0o755 if name.endswith(".sh") else 0o644
            tar.addfile(entry, io.BytesIO(content))
    return hashlib.sha256(path.read_bytes()).hexdigest() + "  " + path.name


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--d2e", help="D2E checkout for self-contained npm packages")
    mode.add_argument("--worker", action="store_true", help="Private archives for a wheel-equipped worker")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--version", default="0.1.0-rc.1")
    parser.add_argument("--unscoped", action="store_true", help="Use public npm names")
    args = parser.parse_args()
    if args.worker:
        args.output = args.output / "worker"
        args.unscoped = True
    args.output.mkdir(parents=True, exist_ok=True)
    for group in ("hades", "cohort_discovery"):
        print(build(group, args.d2e, args.output, args.version, args.unscoped))
