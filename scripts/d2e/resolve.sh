#!/usr/bin/env bash
# Follow TREX's first-parent search. Never silently move a selected revision.
set -euo pipefail
cd _d2e
revisions=$(git rev-parse HEAD)
if [[ $D2E_REF == develop && -z $D2E_TAG ]]; then
  revisions=$(git rev-list --first-parent --max-count=30 HEAD)
fi
for rev in $revisions; do
  tag=${D2E_TAG:-develop-${rev:0:7}}
  [[ $tag =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] || exit 1
  echo "Checking $rev against $tag"
  images=$(git show "$rev:docker-compose.yml" "$rev:docker-compose-ci.yml" |
    sed -nE '/image:.*\$\{DOCKER_IMAGE_PREFIX[^}]*\}[a-z0-9-]+:\$\{DOCKER_TAG_NAME/s/.*\}([a-z0-9-]+):\$\{DOCKER_TAG_NAME.*/\1/p' | sort -u)
  grep -qx d2e-trex <<< "$images" || exit 1
  for image in $images; do
    docker manifest inspect "ghcr.io/ohdsi/$image:$tag" >/dev/null || continue 2
  done
  echo "revision=$rev" >> "$GITHUB_OUTPUT"
  echo "tag=$tag" >> "$GITHUB_OUTPUT"
  echo "Testing $GITHUB_SHA with OHDSI/Data2Evidence@$rev ($tag)" >> "$GITHUB_STEP_SUMMARY"
  exit 0
done
echo "::error::No matching D2E image set found"
exit 1
