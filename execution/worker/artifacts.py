"""Verify local worker archives before staging each run."""

import hashlib
import io
import json
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PINS = json.loads((HERE / "pins.json").read_bytes())
PACKAGES = PINS["packages"]


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def verify(name, artifacts):
    pin = PACKAGES[name]
    payload = (artifacts / f"{name}-{PINS['version']}.tgz").read_bytes()
    require(
        hashlib.sha256(payload).hexdigest() == pin["sha256"], f"{name} digest mismatch"
    )
    with tarfile.open(fileobj=io.BytesIO(payload)) as archive:
        require(not any("_shared_flow_utils" in p for p in archive.getnames()),
                "Archive shadows the installed client")
        metadata = json.load(archive.extractfile("package/package.json"))
    require(
        metadata.get("private") is True and metadata["name"] == name and metadata["version"] == PINS["version"],
        "Unexpected worker package",
    )
    group = metadata["trex"]["flow"]
    require(group["workQueue"] == "studies", "Unexpected queue")
    require(
        [f["name"] for f in group["flows"]] == pin["flows"], "Unexpected flow inventory"
    )
    for flow in group["flows"]:
        require(flow["command"] == "/app/run-flow.sh " + name, "Unexpected command")
    return payload, group["flows"]


def runtime_inputs(name):
    inputs = ["pyproject.toml", "pixi.lock"]
    if name == "sibyl-hades-flow":
        inputs += ["renv.lock", "renv.aarch64.lock", "setup_r.sh", "rprofile_java.R"]
    else:
        inputs += ["setup_assets.sh"]
    return inputs


def stage(name, artifacts, target, cache):
    payload, flows = verify(name, artifacts)
    baked = cache / name.removeprefix("sibyl-") / "baked"
    require((baked / ".d2e-env-ready").is_file(), "No baked runtime")
    with tarfile.open(fileobj=io.BytesIO(payload)) as archive:
        archive.extractall(target, filter="data")
    root = target / "package"
    for item in runtime_inputs(name):
        require(
            (baked / item).read_bytes() == (root / item).read_bytes(),
            f"{name}: baked runtime differs at {item}",
        )
    # Mirror the private-run layout used by run-flow.sh. Never select the newest
    # cached installation or merge legacy Python sources into a candidate run.
    envs = baked / ".pixi/envs"
    require((envs / "default").is_dir(), "Missing default environment")
    if name == "sibyl-cohort-discovery-flow":
        require((envs / "bunny").is_dir(), "Missing Bunny environment")
    (root / ".pixi").mkdir()
    (root / ".pixi/envs").symlink_to(envs.resolve(), target_is_directory=True)
    return flows
