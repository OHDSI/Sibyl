#!/usr/bin/env bash
# Follows the runner integration workflow's disposable PostgreSQL and site setup.
set -euo pipefail
: "${RUNNER_TEMP:?}"
docker build --target study -t sibyl-managed:ci -f execution/managed/Dockerfile .
cp "$RUNNER_TEMP/site/site.yml" "$RUNNER_TEMP/site/site.json"
export SIBYL_RESULTS_DIR="$RUNNER_TEMP/managed"
mkdir -p "$SIBYL_RESULTS_DIR"
sudo chown 10001:"$(id -g)" "$SIBYL_RESULTS_DIR"
sudo chmod 2750 "$SIBYL_RESULTS_DIR"
# Keep orchestration writes off SQLite while the worker and API post states.
docker exec omop-db createdb -U synthetic prefect_ci
docker run -d --name orchestration \
  -e PREFECT_API_DATABASE_CONNECTION_URL=postgresql+asyncpg://synthetic:ci-only@omop-db:5432/prefect_ci \
  --network runner-ci \
  -e PREFECT_SERVER_ANALYTICS_ENABLED=false prefecthq/prefect:3.9.9-python3.12 \
  prefect server start --no-ui --host 0.0.0.0
ip=$(docker inspect -f '{{range.NetworkSettings.Networks}}{{.IPAddress}}{{end}}' orchestration)
export PREFECT_API_URL="http://$ip:4200/api"
curl -fsS --retry 36 --retry-delay 3 --retry-all-errors "$PREFECT_API_URL/health"
docker run -d --name study-worker --network runner-ci --init --user "10001:$(id -g)" \
  -e CDM_USER=synthetic -e CDM_PASSWORD=ci-only \
  -e PREFECT_API_URL=http://orchestration:4200/api -e SIBYL_RESULTS_DIR=/results \
  -v "$RUNNER_TEMP/site:/site:ro" -v "$SIBYL_RESULTS_DIR:/results" sibyl-managed:ci
trap 'docker logs study-worker; docker logs --tail 100 orchestration' EXIT
export SIBYL_TEST_DATASET=site SIBYL_TEST_STUDY="$RUNNER_TEMP/study/study.zip"
npm --prefix plugins/execution-api ci
for attempt in {1..60}; do
  if curl -fsS --max-time 5 "$PREFECT_API_URL/deployments/name/sibyl-study/execute" |
    jq -e '.id and .status == "READY" and .paused == false' >/dev/null; then
    break
  fi
  if (( attempt == 60 )); then
    echo "::error::Prefect study deployment did not become ready"
    exit 1
  fi
  sleep 2
done
npm --prefix plugins/execution-api run test:prefect
python3 execution/tests/reference/compare_archives.py "$RUNNER_TEMP/results/reference.zip" "$SIBYL_RESULTS_DIR/"*.zip
SIBYL_TEST_NETWORK=true npm --prefix plugins/execution-api run test:prefect
