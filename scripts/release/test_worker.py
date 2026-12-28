import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
validate = runpy.run_path(str(HERE / "validate-images.py"))["validate"]
PREFIX = "ghcr.io/ohdsi/"
WORKER = PREFIX + "sibyl-d2e-studies-worker@sha256:" + "a" * 64


class WorkerRelease(unittest.TestCase):
    def test_private_pins(self):
        contract = runpy.run_path(str(HERE / "validate-images.py"))["validate_contract"]
        data = dict(image=WORKER, version="1.0.0", sibyl="a"*40, d2e="b"*40, packages={
            "sibyl-hades-flow": dict(flows=["strategus_plugin", "cohort_generator_plugin"], sha256="a"*64),
            "sibyl-cohort-discovery-flow": dict(flows=["cohort_discovery_plugin"], sha256="b"*64),
        })
        contract(data, WORKER, "1.0.0", "a"*40)
        for change in [dict(image="other"), dict(version="2"), dict(d2e=""), dict(packages={})]:
            with self.assertRaises(ValueError):
                contract({**data, **change}, WORKER, "1.0.0", "a"*40)

    def test_index_only_promotes_matching_platforms(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "digests").mkdir()
            for arch, char in [("amd64", "1"), ("arm64", "2")]:
                (root / "digests" / arch).write_text("sha256:" + char*64)
            docker = root / "docker"
            docker.write_text("""#!/bin/bash
set -eu
case "$3:$4" in
  create:*) exit 0 ;;
  inspect:--raw)
    jq -n --arg amd "$(cat digests/amd64)" --arg arm "$(cat digests/arm64)" --arg arch "$ARCH" \
      '{manifests:[{digest:$amd,platform:{os:"linux",architecture:"amd64"}},
                   {digest:$arm,platform:{os:"linux",architecture:$arch}}]}' ;;
  inspect:*) printf 'Digest: sha256:%s\\n' "$DIGEST" ;;
  *) exit 2 ;;
esac
""")
            docker.chmod(0o755)
            for arch in ("amd64", "arm64"):
                result = subprocess.run(
                    ["bash", HERE / "worker-index.sh"], cwd=root, capture_output=True,
                    env=dict(os.environ, PATH=tmp + ":" + os.environ["PATH"], ARCH=arch,
                             GITHUB_REPOSITORY_OWNER="OHDSI", GITHUB_RUN_ID="1",
                             GITHUB_RUN_ATTEMPT="1", GITHUB_OUTPUT="output", DIGEST="a"*64),
                )
                self.assertEqual(result.returncode == 0, arch == "arm64", result.stderr)
            self.assertEqual((root / "output").read_text(), f"image={WORKER}\n")

    def test_inventory(self):
        refs = [PREFIX + name + "@sha256:" + "b" * 64 for name in (
            "sibyl", "sibyl-runner", "sibyl-study", "sibyl-discovery", "sibyl-pythia"
        )]
        validate(refs + [WORKER], "OHDSI", WORKER)
        for invalid in [refs, refs + [WORKER, WORKER], refs + [WORKER[:-1]],
                        refs + [WORKER.replace("ohdsi", "external")],
                        refs + [WORKER[:-1] + "b"]]:
            with self.assertRaises(ValueError):
                validate(invalid, "OHDSI", WORKER)

    def test_pull_only_approved_digest(self):
        with tempfile.TemporaryDirectory() as tmp:
            docker = Path(tmp) / "docker"
            docker.write_text('#!/bin/sh\necho "$@"\n')
            docker.chmod(0o755)
            for ref in [WORKER, "latest", WORKER + "0", WORKER.replace("ohdsi", "other")]:
                result = subprocess.run(
                    ["bash", HERE.parent / "d2e/pull-worker.sh"], capture_output=True,
                    text=True, env={"PATH": tmp + ":" + os.environ["PATH"], "SIBYL_WORKER_IMAGE": ref},
                )
                self.assertEqual(result.returncode == 0, ref == WORKER)
                self.assertEqual("pull " + ref in result.stdout, ref == WORKER)


if __name__ == "__main__":
    unittest.main()
