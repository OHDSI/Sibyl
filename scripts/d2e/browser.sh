#!/usr/bin/env bash
set -euo pipefail
suite=$1
docker build -t sibyl-playwright _d2e/tests/e2e
mkdir -p "diagnostics/$suite"/{results,ctrf}
options=()
args=()
case "$suite" in
  atlas)
    options=(-v "$PWD/scripts/d2e/atlas.spec.ts:/work/tests/sibyl.spec.ts:ro"
             -v "$PWD/plugins/results-viewer/examples/ohdsi-report-example-results.zip:/work/Synthetic.zip:ro")
    args=(-- tests/sibyl.spec.ts --workers=1 --retries=0 --max-failures=0)
    ;;
  regression) ;; # Only upstream tests and upstream retry policy
  *) exit 2 ;;
esac
docker run --rm --network=host --ipc=host -e D2E_BASE_URL=https://localhost:443 \
  -e CI=true -e GITHUB_ACTIONS=true -e SKIP_IDP_SPECS=1 \
  -v "$PWD/diagnostics/$suite/results:/work/test-results" \
  -v "$PWD/diagnostics/$suite/ctrf:/work/ctrf" "${options[@]}" \
  sibyl-playwright npm test "${args[@]}"
