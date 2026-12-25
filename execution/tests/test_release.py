import json

import pytest
from build import release


def test_release_requires_evidence_and_matching_files(tmp_path):
    def put(name, data):
        path = tmp_path / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(json.dumps(data))
        return release.digest(path)

    sha = "a" * 64
    img = "registry/image@sha256:"
    evidence = {
        "commit": "candidate",
        "d2e": json.loads((release.ROOT / "upstream.json").read_bytes())["commit"],
        "platforms": ["linux-amd64"],
        "approvals": {"operator": "alice", "scientific": "bob", "d2e": "carol"},
        "images": {
            "runner": img + sha,
            "study": img + sha,
            "discovery": img + sha,
            "previousRunner": img + "b" * 64,
        },
        "artifacts": {},
    }
    for key in ("hades", "discovery", "r", "previousHades", "previousDiscovery"):
        evidence["artifacts"][key] = {"name": key, "sha256": put(key, key)}
    put("evidence.json", evidence)
    with pytest.raises(FileNotFoundError):
        release.verify(tmp_path, "candidate")
    checks = {
        key: {
            "commit": "candidate",
            "status": "passed",
            "sha256": put("linux-amd64/" + key + ".log", key),
        }
        for key in release.CHECKS
    }
    put("linux-amd64/checks.json", checks)
    for module in release.MODULES:
        report = {
            "commit": "candidate",
            "versions": {"r": "4.4.3"},
            "cohorts": {"c": {"count": 1, "members": [1]}},
            "modules": {
                module: {
                    "status": "ok",
                    "counts": [1],
                    "suppression": [True],
                    "estimates": {"value": 0.5},
                }
            },
            "fixtureDigest": sha,
            "specificationSha256": sha,
            "settingsDigest": sha,
            "environmentDigest": sha,
        }
        put("linux-amd64/" + module + "/baseline.json", report)
        for runtime in release.RUNTIMES:
            key = {"native": "r", "cli": "r"}.get(
                runtime, "hades" if runtime == "d2e-kernel" else None
            )
            put(
                "linux-amd64/" + module + "/" + runtime + ".json",
                dict(
                    report,
                    runtime=runtime,
                    artifactSha256=evidence["artifacts"][key]["sha256"] if key else sha,
                ),
            )
    assert release.verify(tmp_path, "candidate")["images"]["runner"] == img + sha
    put("linux-amd64/rollback.log", "different")
    with pytest.raises(ValueError, match="rollback"):
        release.verify(tmp_path, "candidate")
