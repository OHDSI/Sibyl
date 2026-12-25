# Reproduce a coverage job

Use Node 22, npm and the checkout root. Configure GitHub Packages access for @ohdsi as usual before installing. The test step does not need registry credentials.

```sh
node scripts/harness.mjs list
node scripts/harness.mjs install plugins/notebook-plugin
node scripts/harness.mjs run plugins/notebook-plugin
node scripts/harness.mjs install all
node scripts/harness.mjs affected central/shared
node scripts/harness.mjs plan "$(git merge-base origin/develop HEAD)"
node scripts/harness.mjs run all
node scripts/coverage-summary.mjs
ENFORCE_CHANGED_COVERAGE=true node scripts/coverage-policy.mjs . "$(git merge-base origin/develop HEAD)"
```

Install uses npm ci and replaces package dependencies. The package runner executes the same locked coverage scripts locally and in CI. It stops on the first failure locally. CI runs each package independently and links its reports. Only aggregate reports from a fresh, complete run on one commit. For browser and native checks see [coverage.md](coverage.md).

The affected command runs unit coverage for a package and its downstream consumers after installation. The plan command lists proposed quality jobs for the diff. Unknown files and configuration changes select the full matrix. This is informational. All PR coverage and quality checks continue to run on their configured paths. Compare with 20 representative PRs before changing scheduling.
