ARG RUNNER_IMAGE=sibyl-runner:local
FROM ghcr.io/prefix-dev/pixi:0.72.2 AS bunny
WORKDIR /opt/discovery
COPY execution/cohort_discovery/pyproject.toml execution/cohort_discovery/pixi.lock ./
RUN (command -v git || (apt-get update && apt-get install -y --no-install-recommends git)) && \
    pixi install --frozen -e bunny && \
    DATASOURCE_DB_DRIVERNAME=duckdb DATASOURCE_DUCKDB_PATH_TO_DB=:memory: DATASOURCE_DB_SCHEMA=main \
    .pixi/envs/bunny/bin/python -c 'import hutch_bunny.core.db'

FROM ${RUNNER_IMAGE} AS study
WORKDIR /app/execution
COPY execution/core core
COPY execution/managed managed
COPY execution/hades/renv.lock hades/renv.lock
ENV PYTHONPATH=/app/execution HOME=/tmp PREFECT_HOME=/tmp/.prefect
USER 10001:1000
ENTRYPOINT ["python","-m","managed.serve"]
CMD []

FROM prefecthq/prefect:3.9.9-python3.12 AS discovery
COPY --from=bunny /opt/discovery/.pixi/envs/bunny /opt/discovery/.pixi/envs/bunny
WORKDIR /app/execution
COPY execution/core core
COPY execution/managed managed
COPY execution/cohort_discovery/cohort_discovery_plugin cohort_discovery_plugin
ENV PYTHONPATH=/app/execution HOME=/tmp PREFECT_HOME=/tmp/.prefect \
    SIBYL_PROVIDER=standalone SIBYL_WORKLOAD=discovery SIBYL_BUNNY_PYTHON=/opt/discovery/.pixi/envs/bunny/bin/python
USER 10001:1000
ENTRYPOINT ["python","-m","managed.serve"]
CMD []
