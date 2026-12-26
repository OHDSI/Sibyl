# Reproduce a coverage job

Use Node 22, npm and the checkout root. Configure GitHub Packages access for @ohdsi as usual before installing. The test step does not need registry credentials.

```sh
git fetch origin
git remote set-head origin --auto
node scripts/harness.mjs list
node scripts/harness.mjs install plugins/notebook-plugin
node scripts/harness.mjs run plugins/notebook-plugin
node scripts/harness.mjs install all
node scripts/harness.mjs affected central/shared
node scripts/harness.mjs plan "$(git merge-base origin/HEAD HEAD)"
node scripts/harness.mjs run all
# Install the report parser when the coverage integrity tools are present.
if [ -f scripts/coverage-tools/package-lock.json ]; then npm ci --prefix scripts/coverage-tools --ignore-scripts; fi
node scripts/coverage-summary.mjs
ENFORCE_CHANGED_COVERAGE=true node scripts/coverage-policy.mjs . "$(git merge-base origin/HEAD HEAD)"
```

Install uses npm ci and replaces package dependencies. The package runner executes the same locked coverage scripts locally and in CI. It stops on the first failure locally. CI runs each package independently and links its reports. Only aggregate reports from a fresh, complete run on one commit. For browser and native checks see [coverage.md](coverage.md).

The affected command runs unit coverage for a package and its downstream consumers after installation. The plan command lists proposed quality jobs for the diff. Unknown files and configuration changes select the full matrix. This is informational. All PR coverage and quality checks continue to run on their configured paths. Compare with 20 representative PRs before changing scheduling.

## CI baseline and shadow selection

Run `node scripts/harness-metrics.mjs {31..50}` in Bash with gh signed in for Actions read access. This uses the final PR head commit for each number, includes reruns and counts all PR workflows on that commit. Elapsed time spans workflow creation to the final update. Job start delay includes waiting for dependencies. Runner minutes sum job durations without billing rounding. Use a comparable set of changes for follow-up measurements. The tool rejects incomplete pages and unfinished runs.

For #31–50 the median was 82.5 seconds, p95 was 589 seconds, and the p95 job start delay was 101 seconds. Total job time was 247.55 minutes. Three PRs had first-attempt failures. #46 and #47 hit notebook startup issues. On #44 the Central web job timed out installing Chromium dependencies. Preview selection would have omitted that job and saved an estimated 52.67 minutes overall, or 21.3%. The timeout alone accounts for a substantial portion of this estimate. Do not treat this as realized savings.

Keep selection advisory until a prospective 20-PR sample has zero missed failures, at least 25% lower runner time and no p95 regression. Keep full nightly and manual checks. A failed job on a rerun must remain visible in the history.
