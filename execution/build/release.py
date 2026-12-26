"""Check an externally reviewed candidate. Emit a rollback manifest only on success."""

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests/reference"))
from compare import compare

MODULES = (
    "CohortDiagnostics",
    "Incidence",
    "CohortMethod",
    "SCCS",
    "PLP",
    "TreatmentPatterns",
)
RUNTIMES = ("native", "cli", "container", "prefect", "d2e-kernel")
CHECKS = (
    "graph",
    "cohort-generator",
    "designer",
    "trex",
    "postgresql",
    "concurrency",
    "pinned-client",
    "candidate-client",
    "results-viewer",
    "storage-reimport",
    "token-renewal",
    "late-upload",
    "worker-loss",
    "cancel",
    "dispatch-replay",
    "invalid-artifact",
    "disk-full",
    "disclosure",
    "relay",
    "network-review",
    "fresh-worker",
    "cached-worker",
    "wrong-cache",
    "offline",
    "rollback",
    "driver-licenses",
    "registry-access",
)


def require(value, message):
    if not value:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def verify(directory, commit):
    evidence = json.loads((directory / "evidence.json").read_bytes())
    require(evidence["commit"] == commit, "Unrelated candidate")
    pin = json.loads((ROOT / "upstream.json").read_bytes())["commit"]
    require(evidence["d2e"] == pin, "Different D2E reference")
    for role in ("scientific", "operator", "d2e"):
        require(evidence["approvals"][role].strip(), "Missing approval for " + role)
    for image in ("runner", "study", "discovery", "previousRunner"):
        require(
            re.fullmatch(
                r"[a-z0-9._/-]+@sha256:[a-f0-9]{64}", evidence["images"][image]
            ),
            "Unpinned image " + image,
        )
    require(
        evidence["images"]["runner"] != evidence["images"]["previousRunner"],
        "Missing rollback target",
    )
    for key in ("hades", "discovery", "r", "previousHades", "previousDiscovery"):
        file = evidence["artifacts"][key]
        require(
            Path(file["name"]).name == file["name"]
            and digest(directory / file["name"]) == file["sha256"],
            "Wrong artifact " + key,
        )
    require("linux-amd64" in evidence["platforms"], "Missing AMD64")
    for platform in evidence["platforms"]:
        require(platform in ("linux-amd64", "linux-arm64"), "Unexpected platform")
        path = directory / platform
        checks = json.loads((path / "checks.json").read_bytes())
        for key in CHECKS:
            item = checks[key]
            require(
                item["status"] == "passed"
                and item["commit"] == commit
                and digest(path / (key + ".log")) == item["sha256"]
                and (path / (key + ".log")).stat().st_size > 0,
                "Missing or unsuccessful check " + key,
            )
        for module in MODULES:
            folder = path / module
            baseline = json.loads((folder / "baseline.json").read_bytes())
            require(module in baseline["modules"], "Missing module " + module)
            for runtime in RUNTIMES:
                actual = json.loads((folder / (runtime + ".json")).read_bytes())
                require(
                    actual["commit"] == commit
                    and actual["runtime"] == runtime
                    and actual["versions"],
                    "Wrong runtime",
                )
                expected = {"native": "r", "cli": "r", "d2e-kernel": "hades"}.get(
                    runtime
                )
                resolved = (
                    evidence["artifacts"][expected]["sha256"]
                    if expected
                    else evidence["images"][
                        "runner" if runtime == "container" else "study"
                    ].split(":")[-1]
                )
                require(
                    actual["artifactSha256"] == resolved, "Unexpected resolved artifact"
                )
                compare(baseline, actual)
    return {**evidence, "evidenceSha256": digest(directory / "evidence.json")}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    head = subprocess.check_output(
        ["git", "-C", ROOT, "rev-parse", "HEAD"], text=True
    ).strip()
    print(json.dumps(verify(args.directory, head), indent=2))
