"""Compare two independently produced synthetic study reports, never patient exports."""

import json
import math
import sys
from pathlib import Path


def compare(reference, actual):
    # Integer keys are synthetic person IDs. Never accept counts alone as parity.
    for report in (reference, actual):
        if not report["cohorts"] or not report["modules"]:
            raise ValueError("empty report")
        for cohort in report["cohorts"].values():
            members = cohort["members"]
            if (
                not all(type(i) is int for i in members)
                or len(set(members)) != cohort["count"]
                or len(members) != cohort["count"]
            ):
                raise ValueError("invalid membership or count")
    for key in (
        "fixtureDigest",
        "specificationSha256",
        "settingsDigest",
        "environmentDigest",
    ):
        if not reference[key] or reference[key] != actual[key]:
            raise ValueError(f"different {key}")
    if reference["cohorts"].keys() != actual["cohorts"].keys():
        raise ValueError("different cohort definitions")
    for key, expected in reference["cohorts"].items():
        if sorted(actual["cohorts"][key]["members"]) != sorted(expected["members"]):
            raise ValueError(f"membership mismatch for {key}")
    if reference["modules"].keys() != actual["modules"].keys():
        raise ValueError("module set differs")
    for key, expected in reference["modules"].items():
        got = actual["modules"][key]
        for field in ("status", "counts", "suppression"):
            if got[field] != expected[field]:
                raise ValueError(f"{key} {field} differs")
        if got["estimates"].keys() != expected["estimates"].keys():
            raise ValueError(f"{key} estimate names differ")
        for name, x in expected["estimates"].items():
            y = got["estimates"][name]
            if x is None and y is None:
                continue
            if any(
                type(v) not in (float, int) or not math.isfinite(v) for v in (x, y)
            ) or abs(x - y) > 1e-8 + 1e-6 * abs(x):
                raise ValueError(f"{key} {name} outside tolerance")


if __name__ == "__main__":
    compare(*(json.loads(Path(p).read_text()) for p in sys.argv[1:]))
