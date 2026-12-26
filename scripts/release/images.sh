#!/usr/bin/env bash
set -euo pipefail

mkdir -p release
registry="ghcr.io/${GITHUB_REPOSITORY_OWNER,,}"
publish_image() {
  local image="$registry/$1" metadata="$RUNNER_TEMP/$1.json"
  shift
  docker buildx build --metadata-file "$metadata" \
    --output "type=image,name=$image,push-by-digest=true,name-canonical=true,push=true" \
    --label "org.opencontainers.image.source=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" \
    --label "org.opencontainers.image.revision=$GITHUB_SHA" "$@" .
  digest=$(jq -er '."containerimage.digest"' "$metadata")
  echo "$image@$digest" >> "release/images-$GROUP.txt"
}

case "$GROUP" in
  web)
    web=(--secret id=ghtoken,env=GH_TOKEN)
    publish_image sibyl --target standalone "${web[@]}"
    docker buildx build "${web[@]}" --target npm-assets --output "type=local,dest=$RUNNER_TEMP/assets" .
    base=$(awk '/^x-pythia-trex:/ {print $3}' docker-compose.pythia.yml)
    [[ "$base" == ghcr.io/ohdsi/trexsql@sha256:* ]]
    publish_image sibyl-pythia --target sibyl-pythia --build-arg "TREX_IMAGE=$base" "${web[@]}"
    export PYTHIA_ASSETS="$RUNNER_TEMP/pythia-assets"
    docker buildx build --target pythia-assets --output "type=local,dest=$PYTHIA_ASSETS" .
    node --test docker/pythia.test.mjs
    ;;
  runner)
    publish_image sibyl-runner -f execution/docker/Dockerfile --network none
    publish_image sibyl-study -f execution/managed/Dockerfile --target study \
      --build-arg "RUNNER_IMAGE=$registry/sibyl-runner@$digest"
    ;;
  discovery)
    publish_image sibyl-discovery -f execution/managed/Dockerfile --target discovery
    ;;
  *) exit 1 ;;
esac
