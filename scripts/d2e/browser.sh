#!/usr/bin/env bash
set -euo pipefail
suite=$1
docker build -t sibyl-playwright _d2e/tests/e2e
mkdir -p "diagnostics/$suite"/{results,ctrf}
options=()
args=()
case "$suite" in
  atlas)
    # Chromium validates service-worker scripts separately from page navigation.
    # Trust only the disposable local Caddy certificate in the Atlas browser.
    spki=$(openssl s_client -connect "localhost:${PORT:?}" -servername localhost </dev/null 2>/dev/null |
      openssl x509 -noout -pubkey | openssl pkey -pubin -outform der |
      openssl dgst -sha256 -binary | openssl base64 -A)
    options=(-e "D2E_LOCAL_CERT_SPKI=$spki"
             -v "$PWD/scripts/d2e/atlas.spec.ts:/work/tests/sibyl.spec.ts:ro"
             -v "$PWD/plugins/results-viewer/examples/ohdsi-report-example-results.zip:/work/Synthetic.zip:ro")
    args=(-- tests/sibyl.spec.ts --workers=1 --retries=0 --max-failures=0)
    ;;
  regression) ;; # Only upstream tests and upstream retry policy
  *) exit 2 ;;
esac
docker run --rm --network=host --ipc=host -e D2E_BASE_URL="https://localhost:${PORT:?}" \
  -e CI=true -e GITHUB_ACTIONS=true -e SKIP_IDP_SPECS=1 \
  -v "$PWD/diagnostics/$suite/results:/work/test-results" \
  -v "$PWD/diagnostics/$suite/ctrf:/work/ctrf" "${options[@]}" \
  sibyl-playwright npm test "${args[@]}"
