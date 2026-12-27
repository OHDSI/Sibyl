#!/usr/bin/env bash
set -euo pipefail
cd _d2e
export ENV_TYPE=remote CADDY__CONFIG=./deploy/caddy-config
cli() { node ./scripts/dist/cli.js -e -v develop -c ./docker-compose-ci.yml "$@"; }
if [[ $1 == stop ]]; then cli stop; exit; fi
healthy() {
  for i in {1..90}; do
    if [[ $(docker inspect -f '{{.State.Health.Status}}' d2e-trex 2>/dev/null) == healthy ]]; then
      [[ $(docker inspect -f '{{.Config.Image}}' d2e-trex) == "ghcr.io/ohdsi/d2e-trex:$DOCKER_TAG_NAME" ]]
      return
    fi
    sleep 5
  done
  echo "::error::TREX startup timed out"
  exit 1
}

npm install
node scripts/patch-seed-for-e2e.js
init_choice=y cli init
# Extend upstream CI's overlay, preserving its seed patch and rate limits.
plugins=/usr/src/bundled-plugins/atlas/resources/atlas/plugins
for name in notebook studies strategus network results-viewer; do
  id=$name-plugin
  if [[ $name == results-viewer ]]; then id=$name; fi
  mkdir -p "candidate/$id"
  tar xzf ../candidate/sibyl-"$name"-*.tgz --strip-components=2 -C "candidate/$id" package/dist
  test -s "candidate/$id/index.system.js"
  sed -i "/^    volumes:$/a\\      - ./candidate/$id:$plugins/$id:ro" docker-compose-ci.yml
done
cli start
healthy
cli setupdemo
cli checkflow
cli stop
cli start
healthy
for dir in candidate/*; do
  url="https://localhost:${PORT:?}/atlas/plugins/${dir##*/}/index.system.js"
  curl -kfsS --retry 5 --retry-all-errors "$url" | cmp "$dir/index.system.js" -
  sha256sum "$dir/index.system.js" >> "$GITHUB_STEP_SUMMARY"
done
