ARG D2E_WORKER
FROM ${D2E_WORKER}
COPY pins.json /app/sibyl/
COPY artifacts/ /app/sibyl/artifacts/
# The D2E launcher verifies the archives, baked locks, callable entrypoints,
# D2E DAO and Prefect version. Never rewrite runtime inputs to pass this test.
RUN --network=none test -f /app/sibyl/canonical && python3 /app/sibyl/deployment.py --smoke
