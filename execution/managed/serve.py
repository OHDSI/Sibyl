import json
import os
from pathlib import Path

from prefect import serve
from prefect.client.orchestration import get_client
from prefect.client.schemas.objects import ConcurrencyLimitConfig
from prefect.exceptions import ObjectNotFound

from managed.flows import discovery, execute


def deployments():
    if os.environ.get("SIBYL_WORKLOAD") != "discovery":
        yield execute.to_deployment(name="execute", paused=False)
        return
    if os.getenv("SIBYL_DISCOVERY_ENABLED") != "true":
        raise RuntimeError("Discovery disabled")
    for path in sorted(Path(os.getenv("SIBYL_SITE_DIR", "/site")).glob("*.json")):
        cfg = json.loads(path.read_text())
        if not cfg.get("discovery", {}).get("enabled"):
            continue
        name = os.environ["SIBYL_SITE_ID"] + "-" + cfg["datasetId"]
        with get_client(sync_client=True) as client:
            try:
                paused = client.read_deployment_by_name(
                    "sibyl-discovery/" + name
                ).paused
            except ObjectNotFound:
                paused = True
        yield discovery.to_deployment(
            name=name,
            paused=paused,
            parameters={"dataset_id": cfg["datasetId"]},
            interval=max(60, int(os.getenv("SIBYL_POLL_SECONDS", "300"))),
            concurrency_limit=ConcurrencyLimitConfig(
                limit=1, collision_strategy="CANCEL_NEW"
            ),
        )


if __name__ == "__main__":
    serve(
        *deployments(),
        pause_on_shutdown=False,
        limit=int(os.environ.get("SIBYL_MAX_RUNS", "1")),
    )
