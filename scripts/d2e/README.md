# Sibyl in D2E

Run **D2E integration** in GitHub Actions. The default searches up to 30
first-parent revisions of D2E develop for a complete GHCR image set. To
reproduce a run, enter the D2E commit and tag recorded in its job summary.
While the published develop worker uses Prefect 3.6.10, PR checks for Sibyl
3.9.9 use the pinned D2E #4014 merge build and its corresponding checkout.
The job summary records the substitution. Scheduled, main and release runs
always test the published develop stack. Remove the temporary selection in
`resolve.sh` once the new worker reaches develop.

For a custom branch, supply its corresponding image tag. The operator is
responsible for matching explicit tags to commits.

| Event | Suites |
| --- | --- |
| Draft PR | Existing fast checks only |
| Relevant ready PR or main push | Atlas, worker compatibility and rollback, scientific comparison, simulated Relay |
| Nightly at 02:17 UTC or release tag | Above plus upstream D2E Playwright in a fresh stack |
| Manual | Full by default, clear **full** to run the focused suites |

The tag workflow builds and uploads eight local archives first. Only after
integration succeeds can the release workflow build GHCR images and publish
those same archives. The integration workflow has read permissions and no
npm publishing credentials. No branch protection changes are required.

## Interpreting results

* The demo stack uses D2E's upstream CLI, CI overrides and seed data. The
  five UI mounts shadow the bundled plugins. Every served entry point must
  match the candidate bytes. Results reopens the example archive and checks the embedded dashboard.
* The focused suite uses the D2E admin fixture. The Pythia client, Network
  catalog, cohort list and designer capability response are deterministic.
  No external model, coordinator or patient data is required. The upstream
  suite excludes external identity providers as in D2E's demo workflow.
* The scientific suite compares the packaged HADES kernel with a pinned
  D2E baseline and native R on a disposable CDM. Discovery exercises the
  packaged Bunny client against DuckDB, PostgreSQL and a local Relay.
* The studies image checks both candidate archives against the selected
  D2E worker's baked environments. A differing lock or Prefect version is
  an incompatibility. Align the runtime upstream before releasing. The
  demo checks deployment IDs, schedules and the latest 100 run IDs per flow
  before, during and after the image switch. Registration and cancellation
  use an isolated Prefect server. Scientific comparisons run separately
  from the live worker switch.
* Failure artifacts include Playwright traces, video, screenshots and
  container status where available. They may contain disposable session data.
  Retention is three days. Do not attach traces to public issues.

Run `python3 scripts/d2e/test_resolve.py` locally to check revision selection.
Run the stack scripts only on disposable Linux runners with Docker.

## Sibyl studies worker release

The tag workflow stages the two native worker builds in GHCR and verifies
the AMD64 and ARM64 child digests in the index. A staging tag is temporary
in purpose and must never be used as a deployment pin. The version tag and
npm publication wait for the integration suite. The suite uses the immutable
index reference through D2E's existing canonical studies image override.
No D2E pilot route or alias registration is required.

* The synthetic runner job executes the worker's private HADES archive
  against PostgreSQL and compares Strategus CSVs and all 100 cohort IDs.
* Discovery runs the worker's packaged Bunny child against both fixture
  databases and the local Relay. The suite runs on AMD64. Each architecture
  independently runs offline entry point, wheel and Prefect import checks.
* The stack job checks startup and history on the original worker, the
  staged image and the original again. It records the private archive hashes
  extracted from the image, the tested D2E commit and the Sibyl build in
  studies-worker.json. Use this file alongside images.txt and SHA256SUMS.
  The npm archives are distinct and cannot supply these hashes.

For a rehearsal, dispatch D2E integration with full enabled and worker_image
set to `ghcr.io/ohdsi/sibyl-d2e-studies-worker@sha256:<index-digest>`.
Leave it empty for the existing npm overlay tests.
This rehearsal does not publish or alter a running site. Failures block
promotion. For a site rollback, drain the queue and restore the previous
digest and configuration together. Scientific validation on site-specific
databases and identity providers remains a separate operator responsibility.
