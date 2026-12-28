"""Fail before publishing npm packages if image inventory is incomplete."""
import json
import os
from pathlib import Path
import re


def validate(refs, owner, worker):
    names = {"sibyl", "sibyl-study", "sibyl-discovery", "sibyl-runner",
             "sibyl-pythia", "sibyl-d2e-studies-worker"}
    prefix = f"ghcr.io/{owner.lower()}/"
    for ref in refs:
        repo, _, digest = ref.partition("@")
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest) or not repo.startswith(prefix):
            raise ValueError("Invalid release image reference")
        name = repo[len(prefix):]
        if name not in names:
            raise ValueError(f"Unexpected or duplicate image {name}")
        if name == "sibyl-d2e-studies-worker" and ref != worker:
            raise ValueError("Worker differs from the tested index")
        names.remove(name)
    if names:
        raise ValueError(f"Missing images {sorted(names)}")


def validate_contract(data, worker, version, commit):
    if (data["image"] != worker or data["version"] != version
            or data["sibyl"] != commit or not re.fullmatch("[a-f0-9]{40}", data["d2e"])):
        raise ValueError("Worker release metadata mismatch")
    expected = {
        "sibyl-hades-flow": ["strategus_plugin", "cohort_generator_plugin"],
        "sibyl-cohort-discovery-flow": ["cohort_discovery_plugin"],
    }
    if set(data["packages"]) != set(expected):
        raise ValueError("Unexpected worker inventory")
    for name, flows in expected.items():
        pin = data["packages"][name]
        if pin["flows"] != flows or not re.fullmatch("[a-f0-9]{64}", pin["sha256"]):
            raise ValueError(f"Invalid flow pin for {name}")


if __name__ == "__main__":
    root = Path("release")
    refs = [line for path in sorted(root.glob("images-*.txt"))
            for line in path.read_text().splitlines()]
    validate(refs, os.environ["GITHUB_REPOSITORY_OWNER"], os.environ["TESTED_WORKER"])
    validate_contract(json.loads((root / "studies-worker.json").read_text()),
                      os.environ["TESTED_WORKER"], os.environ["VERSION"], os.environ["GITHUB_SHA"])
    (root / "images.txt").write_text("\n".join(refs) + "\n")
