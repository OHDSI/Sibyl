#!/usr/bin/env bash
set -euo pipefail
if ! [[ ${SIBYL_WORKER_IMAGE:-} =~ ^ghcr\.io/ohdsi/sibyl-d2e-studies-worker@sha256:[a-f0-9]{64}$ ]]; then
  echo "::error::Expected an immutable OHDSI Sibyl studies worker digest" >&2
  exit 1
fi
if [[ -n ${WORKER_PULL_TOKEN:-} ]]; then
  DOCKER_CONFIG=$(mktemp -d)
  export DOCKER_CONFIG
  trap 'rm -rf "$DOCKER_CONFIG"' EXIT
  printf "%s" "$WORKER_PULL_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
fi
docker pull "$SIBYL_WORKER_IMAGE"
