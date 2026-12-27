"""Run via stdin inside the demo worker. Never export Prefect run parameters."""

import hashlib
import json
import sys

sys.path.insert(0, "/app/sibyl")
from deployment import PACKAGES, api

snapshot = {}
for package in PACKAGES.values():
    for name in package["flows"]:
        deployment = api(f"/deployments/name/{name}/{name}")
        if deployment["work_queue_name"] != "studies":
            raise ValueError(f"Incorrect queue for {name}")
        runs = api(
            "/flow_runs/filter",
            {
                "deployments": {"id": {"any_": [deployment["id"]]}},
                "sort": "START_TIME_DESC",
                "limit": 100,
            },
        )
        snapshot[name] = {
            "deployment": {
                key: deployment[key] for key in ("id", "flow_id", "paused", "schedules")
            },
            "history": sorted(run["id"] for run in runs),
        }
print(hashlib.sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest())
