#!/usr/bin/env bash
set -euo pipefail
docker build -t sibyl-playwright _d2e/tests/e2e
mkdir -p diagnostics/atlas
docker run --rm --network=host --ipc=host -e D2E_BASE_URL="https://localhost:${PORT:?}" \
  -e CI=true -e GITHUB_ACTIONS=true -e SKIP_IDP_SPECS=1 \
  -v "$PWD/diagnostics/atlas:/work/test-results" \
  -v "$PWD/scripts/d2e/atlas.spec.ts:/work/tests/sibyl.spec.ts:ro" \
  sibyl-playwright npm test -- tests/sibyl.spec.ts --workers=1 --retries=0 --max-failures=0
