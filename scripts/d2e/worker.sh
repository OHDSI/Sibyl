#!/usr/bin/env bash
set -euo pipefail
worker=_d2e/services/alp-dataflow-gen-worker/sibyl
base=ghcr.io/ohdsi/d2e-dataflow-gen-worker-studies:$DOCKER_TAG_NAME
context=$(mktemp -d)
python3 scripts/d2e/worker.py "$worker" candidate "$context"
cp "$context/pins.json" "$worker/"
cp -r "$context/artifacts" "$worker/"
python3 "$worker/test_canonical.py"
python3 "$worker/test_parity.py"
python3 "$worker/deployment.py"
docker pull "$base"
# Test against a throwaway Prefect instance in the worker's own environment.
# The published image remains available for rollback with its original pins.
docker run --rm --network none -v "$PWD/$worker:/test:ro" \
  -e PREFECT_SERVER_ANALYTICS_ENABLED=false --entrypoint /opt/worker/.pixi/envs/default/bin/python \
  "$base" /test/test_prefect.py
docker build -f scripts/d2e/worker.Dockerfile --build-arg D2E_WORKER="$base" -t sibyl-studies:ci "$context"
export COMPOSE_PROFILES=studies
cd _d2e
cli() { ENV_TYPE=remote CADDY__CONFIG=./deploy/caddy-config node scripts/dist/cli.js -e -v develop -c ./docker-compose-ci.yml -s alp-dataflow-gen-worker-studies "$@"; }
container=d2e-dataflow-gen-worker-studies
verify_worker() {
  cli start
  test "$(docker inspect -f '{{.Image}}' "$container")" = "$(docker image inspect -f '{{.Id}}' "$SIBYL_STUDIES_WORKER_IMAGE")"
  for attempt in {1..90}; do
    [[ $(docker inspect -f "{{.State.Health.Status}}" "$container") == healthy ]] && break
    sleep 5
  done
  test "$(docker inspect -f "{{.State.Health.Status}}" "$container")" = healthy
  docker exec "$container" python3 /app/sibyl/deployment.py --smoke
}
snapshot() { docker exec -i "$container" python3 - < ../scripts/d2e/history.py; }
trap 'cli stop' EXIT
export SIBYL_STUDIES_WORKER_IMAGE=$base
verify_worker
before=$(snapshot)
for image in sibyl-studies:ci "$base"; do
  cli stop
  export SIBYL_STUDIES_WORKER_IMAGE=$image
  verify_worker
  test "$before" = "$(snapshot)" || { echo "::error::Deployment or history drift with $image"; exit 1; }
done
