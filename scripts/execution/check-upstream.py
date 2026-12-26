"""Compare D2E git objects with the imported baseline without modifying either tree."""

import argparse
import json
import subprocess
from pathlib import Path

BASELINE = Path(__file__).resolve().parents[2] / "execution/upstream.json"
PATHS = [
    "plugins/flows/" + group
    for group in (
        "hades",
        "cohort_discovery",
        "_shared_flow_utils",
        "build/stage_package.sh",
    )
]
PATHS += [
    "services/alp-dataflow-gen-worker",
    "plugins/functions/jobplugins/src/services/PrefectService.ts",
    "plugins/functions/strategus-analysis/src/results",
    "LICENSE",
]


def inventory(repo, ref):
    def git(*args):
        return subprocess.check_output(["git", "-C", repo, *args], text=True).strip()

    commit = git("rev-parse", "--verify", ref + "^{commit}")
    objects = {}
    for line in git("ls-tree", "-r", commit, "--", *PATHS).splitlines():
        meta, path = line.split("\t", 1)
        objects[path] = meta.split()[-1]
    if not all(
        any(p == root or p.startswith(root + "/") for p in objects) for root in PATHS
    ):
        raise SystemExit("Missing D2E source group, check repository and ref")
    return {
        "repository": "https://github.com/OHDSI/Data2Evidence",
        "commit": commit,
        "license": "Apache-2.0",
        "objects": objects,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout")
    parser.add_argument("ref", nargs="?", default="HEAD")
    parser.add_argument("--print-inventory", action="store_true")
    args = parser.parse_args()
    snapshot = inventory(args.checkout, args.ref)
    if args.print_inventory:
        print(json.dumps(snapshot, indent=2))
    else:
        old = json.loads(BASELINE.read_text())["objects"]
        now = snapshot["objects"]
        changes = [
            key
            for key in sorted(old.keys() | now.keys())
            if old.get(key) != now.get(key)
        ]
        for path in changes:
            print(
                "added"
                if path not in old
                else "removed"
                if path not in now
                else "changed",
                path,
            )
        print(len(changes), "paths differ at", snapshot["commit"])
        raise SystemExit(bool(changes))
