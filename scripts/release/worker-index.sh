#!/usr/bin/env bash
# Assemble by digest. Reserve the release version tag for the tested index.
set -euo pipefail
repo="ghcr.io/${GITHUB_REPOSITORY_OWNER,,}/sibyl-d2e-studies-worker"
refs=()
for arch in amd64 arm64; do
  digest=$(cat "digests/$arch")
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]
  refs+=("$repo@$digest")
done
stage="$repo:staging-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
docker buildx imagetools create -t "$stage" "${refs[@]}"
digest=$(docker buildx imagetools inspect "$stage" | awk '$1=="Digest:" {print $2}')
[[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]
ref="$repo@$digest"
docker buildx imagetools inspect --raw "$ref" | jq -e \
  --arg amd "$(cat digests/amd64)" --arg arm "$(cat digests/arm64)" '
  (.manifests | length) == 2 and
  ([.manifests[] | select(.platform.os == "linux") | {key: .platform.architecture, value: .digest}]
    | from_entries) == {amd64: $amd, arm64: $arm}'
mkdir -p release
echo "$ref" > release/images-worker.txt
echo "image=$ref" >> "$GITHUB_OUTPUT"
