#!/usr/bin/env bash
# Follow TREX's first-parent search. Never silently move a selected revision.
set -euo pipefail
cd _d2e
revisions=$(git rev-parse HEAD)
if [[ $D2E_REF == develop && -z $D2E_TAG ]]; then
  revisions=$(git rev-list --first-parent --max-count=30 HEAD)
fi
published() {
  local rev=$1 tag=$2 images image
  echo "Checking $rev against $tag"
  images=$(git show "$rev:docker-compose.yml" "$rev:docker-compose-ci.yml" |
    sed -nE '/image:.*\$\{DOCKER_IMAGE_PREFIX[^}]*\}[a-z0-9-]+:\$\{DOCKER_TAG_NAME/s/.*\}([a-z0-9-]+):\$\{DOCKER_TAG_NAME.*/\1/p' | sort -u) || return 1
  grep -qx d2e-trex <<< "$images" || exit 1
  for image in $images; do
    docker manifest inspect "ghcr.io/ohdsi/$image:$tag" >/dev/null || return 1
  done
}

for rev in $revisions; do
  tag=${D2E_TAG:-develop-${rev:0:7}}
  [[ $tag =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] || exit 1
  published "$rev" "$tag" || continue
  # Temporary bridge for the coordinated Prefect upgrade. Never substitute
  # an upstream PR for releases, scheduled runs or explicitly selected refs.
  if [[ ${GITHUB_EVENT_NAME:-} == pull_request && $D2E_REF == develop && -z $D2E_TAG ]] &&
      git grep -qF 'prefect[docker,shell]==3.6.10' "$rev" -- plugins/flows/hades/pyproject.toml &&
      grep -qF 'prefect[docker,shell]==3.9.9' ../execution/hades/pyproject.toml; then
    echo "::notice::D2E $tag uses Prefect 3.6.10. Testing the matching D2E #4014 build."
    rev=9a569e2f9326e584060d1bf4ad91e1972b0276ed
    tag=pr-4014-${rev:0:7}
    git fetch --no-tags --depth=1 origin "$rev"
    published "$rev" "$tag"
  fi
  echo "revision=$rev" >> "$GITHUB_OUTPUT"
  echo "tag=$tag" >> "$GITHUB_OUTPUT"
  echo "Testing $GITHUB_SHA with OHDSI/Data2Evidence@$rev ($tag)" >> "$GITHUB_STEP_SUMMARY"
  exit 0
done
echo "::error::No matching D2E image set found"
exit 1
