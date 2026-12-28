# syntax=docker/dockerfile:1
# OHDSI/Data2Evidence 5f2c66106dc29c8e9a7d0e7e31e083279f562c20
FROM ghcr.io/ohdsi/d2e-worker-base@sha256:cf06a37cfd1ab0993d98fa8bed25bf6bfe2539678fc2869027e2290ec2551e4b AS base

# Install only the platform-independent wheel. The frozen HADES environment
# supplies its dependencies and also runs the discovery parent.
FROM --platform=$BUILDPLATFORM python:3.12-slim AS client
COPY --from=base /opt/d2e/wheels/ /wheels/
RUN --network=none python -m pip install --no-index --no-deps --no-compile \
    --target /client /wheels/d2e_flow_client-*.whl

FROM --platform=$BUILDPLATFORM python:3.12-slim AS packages
WORKDIR /src
COPY LICENSE .
COPY execution/ execution/
ARG FLOW_VERSION=0.0.0-ci
RUN --network=none python execution/worker/pack.py "$FLOW_VERSION" \
    && python execution/worker/test_candidate.py \
    && python execution/worker/test_canonical.py

FROM base AS studies
WORKDIR /var/lib/d2e-flows/hades-flow/baked
COPY execution/hades/pyproject.toml execution/hades/pixi.lock execution/hades/renv.lock execution/hades/renv.aarch64.lock execution/hades/rprofile_java.R execution/hades/setup_r.sh ./
RUN --mount=type=secret,id=github_pat \
    --mount=type=cache,target=/opt/pixi/cache,sharing=locked \
    GITHUB_PAT="$(cat /run/secrets/github_pat 2>/dev/null || true)" \
    MAKEFLAGS="-j$(nproc)" /app/provision-envs.sh --dir "$PWD" \
    && /app/slim-envs.sh --strip "$PWD"
COPY --from=client /client/ .pixi/envs/default/lib/python3.12/site-packages/

WORKDIR /var/lib/d2e-flows/cohort-discovery-flow/baked
COPY execution/cohort_discovery/pyproject.toml execution/cohort_discovery/pixi.lock execution/cohort_discovery/setup_assets.sh ./
RUN --mount=type=cache,target=/opt/pixi/cache,sharing=locked \
    /app/provision-envs.sh --dir "$PWD" \
    && /app/slim-envs.sh --strip "$PWD" \
    && /app/slim-envs.sh --dedupe /var/lib/d2e-flows/cohort-discovery-flow

WORKDIR /app
COPY --from=packages /src/execution/worker/artifacts/ sibyl/artifacts/
COPY --from=packages /src/execution/worker/pins.json sibyl/
COPY execution/worker/artifacts.py execution/worker/deployment.py sibyl/
COPY --chmod=755 execution/worker/run-studies.sh sibyl/
COPY --chmod=755 execution/worker/run-flow.sh /app/run-flow.sh
ENV trex_connection=false D2E_WORKER_QUEUE=studies
RUN --network=none touch sibyl/canonical && python3 sibyl/deployment.py --smoke
CMD ["pixi", "run", "--as-is", "--manifest-path", "/opt/worker/pyproject.toml", "prefect", "worker", "start", "--pool", "process-pool", "--work-queue", "studies", "--with-healthcheck", "--limit", "3"]
