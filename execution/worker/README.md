# Studies process worker

This optional Docker target polls an existing D2E Prefect process pool.
It leaves TREX in charge of canonical deployment registration. It does
not start a Prefect server or replace the standalone runner or Serve images.

From the repository root, run

```sh
docker build -f execution/worker/Dockerfile -t sibyl-d2e-studies-worker:local .
docker run --rm --network none --entrypoint python3 sibyl-d2e-studies-worker:local /app/sibyl/deployment.py --smoke
```

The builder accepts an optional BuildKit secret
`--secret id=github_pat,env=GITHUB_TOKEN` for R dependency downloads and
a `FLOW_VERSION` build argument without the v prefix. Use the multi-platform
base index digest in the Dockerfile when upgrading. Both architectures must
pass the wheel, Prefect version and entry point checks. The Python 3.12
HADES environment runs all three parent flows. Discovery starts Bunny in
its own Python 3.13 environment.

For a local contract check, run from this directory with Python 3.12

```sh
python pack.py 0.0.0-ci
python test_candidate.py
python test_canonical.py
python deployment.py
```

The optional test_prefect.py also needs Prefect 3.9.9 and uses a disposable
server. The generated pins correspond to the private archives in this image.
Do not use the npm checksums to register pilot deployments.

The image inherits the D2E entrypoint, TLS and driver conventions. Supply
the D2E environment and mounts through Compose or Helm. The default command
targets process-pool and the studies queue. Keep each candidate isolated
from production pollers. No rollout or published image is implied by a PR
build. Before cutover, verify scientific output and cancellation in a
disposable stack, drain active runs, and retain the old image for rollback.
