"""Standalone Prefect entry points. Existing D2E flow names remain independent."""

import hashlib
import json
import os
import signal
import subprocess
import tempfile
import zipfile
from pathlib import Path
from uuid import UUID

from core.providers import site_file
from prefect import flow

LOCK = Path(__file__).resolve().parents[1] / "hades/renv.lock"


def digest(payload):
    return hashlib.sha256(payload).hexdigest()


def write_study(path, study_id, revision, specification_sha256, spec_json, environment):
    spec = spec_json.encode()
    lock = LOCK.read_bytes()
    if digest(spec) != specification_sha256:
        raise ValueError("Study checksum mismatch")
    if environment not in ("default", digest(lock)) or os.environ.get(
        "SIBYL_ENVIRONMENT_SHA256", digest(lock)
    ) != digest(lock):
        raise ValueError("Worker environment mismatch")
    specification = "specification/strategus.json"
    runtime = "environment/renv.lock"
    manifest = {
        "schemaVersion": "1.0",
        "studyId": study_id,
        "name": study_id,
        "revision": revision,
        "specificationSha256": specification_sha256,
        "specification": specification,
        "environment": runtime,
        "files": {specification: digest(spec), runtime: digest(lock)},
    }
    with zipfile.ZipFile(path, "x", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(specification, spec)
        archive.writestr(runtime, lock)
        archive.writestr("manifest.json", json.dumps(manifest))


def invoke(args):
    # Isolate the JVM, R and child processes. Never emit private diagnostics to Prefect.
    def terminate(*_):
        if callable(previous):
            previous(*_)
        raise InterruptedError("Study cancelled")

    import threading

    can_trap = threading.current_thread() is threading.main_thread()
    if can_trap:
        previous = signal.signal(signal.SIGTERM, terminate)
    try:
        process = subprocess.Popen(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        try:
            if process.wait(timeout=int(os.getenv("SIBYL_TIMEOUT_SECONDS", "86400"))):
                raise RuntimeError("SibylRunner failed")
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGINT)
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
    finally:
        if can_trap:
            signal.signal(signal.SIGTERM, previous)


@flow(name="sibyl-study", persist_result=False, retries=0)
def execute(
    run_id: str,
    study_id: str,
    revision: str,
    specification_sha256: str,
    spec_json: str,
    dataset_id: str,
    environment: str,
    network: bool = False,
):
    if str(UUID(run_id)) != run_id:
        raise ValueError("Invalid run id")
    config = site_file(dataset_id)
    root = Path(os.environ["SIBYL_RESULTS_DIR"])
    root.mkdir(parents=True, exist_ok=True)
    final = root / f"{run_id}.zip"
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        study = Path(tmp) / "study.zip"
        result = Path(tmp) / "results.zip"
        write_study(
            study, study_id, revision, specification_sha256, spec_json, environment
        )
        if not final.exists():
            invoke(
                [
                    "sibyl-runner",
                    "run",
                    str(study),
                    *(["--network"] if network else []),
                    "--config",
                    str(config),
                    "--output",
                    str(result),
                    "--method",
                    "prefect",
                    "--run-id",
                    run_id,
                    "--dataset-id",
                    dataset_id,
                ]
            )
        source = final if final.exists() else result
        with zipfile.ZipFile(source) as archive:
            manifest = json.loads(archive.read("manifest.json"))
            info = json.loads(archive.read("execution.json"))
            if (
                any(
                    manifest.get(k) != v
                    for k, v in {
                        "studyId": study_id,
                        "revision": revision,
                        "specificationSha256": specification_sha256,
                        "runId": run_id,
                        "method": "prefect",
                        "status": "completed",
                    }.items()
                )
                or info["datasetId"] != dataset_id
                or info["environmentSha256"] != digest(LOCK.read_bytes())
            ):
                raise ValueError("Mismatched result identity")
        if source != final:
            result.chmod(0o640)
            os.link(result, final)


@flow(name="sibyl-discovery", persist_result=False, retries=0)
def discovery(dataset_id: str):
    from cohort_discovery_plugin.flow import cohort_discovery_plugin
    from cohort_discovery_plugin.types import CohortDiscoveryOptions

    cfg = json.loads(site_file(dataset_id).read_bytes())["discovery"]
    options = CohortDiscoveryOptions(
        datasetId=dataset_id,
        databaseCode=cfg["databaseCode"],
        schemaName=cfg["schemaName"],
        cacheId=cfg.get("cacheId"),
    )
    # Run in the scheduled deployment context so policy can observe opt-out.
    cohort_discovery_plugin.fn(options)
