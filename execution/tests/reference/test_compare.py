import copy

import pytest

from .compare import compare

REPORT = {
    "fixtureDigest": "fixture",
    "specificationSha256": "spec",
    "settingsDigest": "settings",
    "environmentDigest": "runtime",
    "cohorts": {"t": {"members": [1, 3], "count": 2}},
    "modules": {
        "cm": {
            "status": "ok",
            "counts": [2],
            "suppression": [True],
            "estimates": {"x": 1.0, "y": None},
        }
    },
}


def test_comparison():
    other = copy.deepcopy(REPORT)
    other["cohorts"]["t"]["members"].reverse()
    other["modules"]["cm"]["estimates"]["x"] += 1e-7
    compare(REPORT, other)
    for obj, k, v in [
        (other["cohorts"]["t"], "members", [2, 3]),
        (other["modules"]["cm"], "suppression", [False]),
        (other["modules"]["cm"]["estimates"], "x", 1.1),
        (other["modules"]["cm"]["estimates"], "y", 0),
    ]:
        original = obj[k]
        obj[k] = v
        with pytest.raises(ValueError):
            compare(REPORT, other)
        obj[k] = original
