"""Trust only the operator's dataset catalogue, never connection settings from a job."""

import json
import os
import re
from pathlib import Path
from types import SimpleNamespace


def site_file(dataset_id: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}", dataset_id):
        raise ValueError("Invalid dataset alias")
    base = Path(os.getenv("SIBYL_SITE_DIR", "/site")).resolve(strict=True)
    config = (base / (dataset_id + ".json")).resolve(strict=True)
    if (
        not config.is_relative_to(base)
        or json.loads(config.read_bytes())["datasetId"] != dataset_id
    ):
        raise ValueError("Dataset configuration mismatch")
    return config


def discovery_credentials(options):
    cfg = json.loads(site_file(options.datasetId).read_bytes())["discovery"]
    if (
        not cfg.get("enabled")
        or options.schemaName != cfg["schemaName"]
        or options.databaseCode != cfg["databaseCode"]
    ):
        raise ValueError("Discovery disabled or dataset binding does not match")
    dialect = cfg["dialect"]
    if dialect not in ("trex", "postgresql", "postgres"):
        raise ValueError("Unsupported discovery database")
    database = cfg["cacheId"] if dialect == "trex" else cfg["databaseName"]
    if not database or (options.cacheId and database != options.cacheId):
        raise ValueError("Invalid database binding")
    return (
        SimpleNamespace(
            dialect=dialect,
            host=cfg["host"],
            port=cfg["port"],
            databaseName=database,
            user=os.environ[cfg["userEnv"]],
            password=os.environ[cfg["passwordEnv"]],
        ),
        cfg["schemaName"],
        database,
    )
