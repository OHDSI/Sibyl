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
