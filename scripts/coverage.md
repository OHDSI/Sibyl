# Coverage checks

The Coverage workflow runs all ten packages on changes under central or plugins, pushes to `develop` or `main`, nightly and on demand. Running the full matrix includes local dependents of shared packages and keeps the weighted total comparable. Each package uploads JUnit, LCOV, HTML and JSON. Missing reports fail the summary. Results Viewer remains in the denominator. Browser, native builder, Deno and mutation tests have separate results.

Run `npm run test:coverage` in each package after installing its dependencies. From the repository root run the following checks.

```sh
git fetch origin
git remote set-head origin --auto
npm ci --prefix scripts/coverage-tools --ignore-scripts
node --test scripts/coverage*.test.mjs
node scripts/coverage-tools/lint.mjs "$(git merge-base HEAD origin/HEAD)"
node scripts/coverage-summary.mjs
ENFORCE_CHANGED_COVERAGE=true node scripts/coverage-policy.mjs . "$(git merge-base HEAD origin/HEAD)"
```

The summary checks every direct Node package in central and plugins against the floor list. Add a lockfile, a matrix entry and floors together. Trex function packages without lockfiles run separately under Deno. Markdown-only Trex skills packs are outside Node coverage. Adding source files, npm scripts, dependencies or a lockfile brings them into the coverage checks. The summary compares JUnit with the checkout's JavaScript and TypeScript `*.spec.*` and `*.test.*` files outside `tests/e2e`. Zero tests, skips, failed or missing suites, mismatched test counts and inconsistent JSON or LCOV measurements block the repository score. PRs also run the Vitest `no-conditional-expect` rule on added assertion lines in those test files.

List each approved opt-in suite by path in `scripts/coverage-tools/suites.mjs` with its reason and UTC review date. The summary reports those suites separately. During the Chromium migration, the WebR and Pyodide baseline exemptions apply only in checkouts that still contain the corresponding jsdom integration files. Expired dates fail the check. At review, move the suite into regular discovery or document why it still needs separate execution and set the next review date.

## Package floors

Package floors in `coverage-policy.mjs` are percentages rounded down to whole points. Raise them after repeatable improvements. For changed lines the check intersects the PR diff with LCOV line and branch records. Branches are attributed to their reported source line. Code without a measurable record does not contribute to either count.

At `5ac8e7c`, [the develop run](https://github.com/OHDSI/Sibyl/actions/runs/51758882332) and [the repeat run](https://github.com/OHDSI/Sibyl/actions/runs/51759757431) both passed 1,014 tests without skips. The changed floors use the lower whole percentage in each column.

| Package | Lines | Statements | Branches | Functions |
| --- | ---: | ---: | ---: | ---: |
| Notebook | 1192/1235 | 1315/1378 | 873/956 | 334/354 |
| Notebook plugin | 1198/1223 | 1198/1223 | 403/450 | 118/139 |
| Strategus | 8495/8700 | 8495/8700 | 1981/2140 and 1982/2141 | 441/524 |

LCOV recorded one additional covered branch each at `SpecDeserializer.ts:1162` and `central/api/src/handlers/studies.ts:87` on the repeat run. API branches moved from 220/237 to 221/238. Missed branch counts stayed constant. All other package metric counts matched exactly.

PRs require 85% of changed executable lines and 75% of changed branches. A zero denominator is reported as unmeasurable. Set the repository Actions variable `ENFORCE_CHANGED_COVERAGE=false` to switch changed coverage to advisory during troubleshooting. Package floors still apply.

The review of PRs #30 through #39 found measurable lines in #30 (21/21), #31 (26/26), #33 (50/50), #35 (49/49) and #37 (1/1). The first four also had measurable branches (8/10, 11/14, 23/24 and 30/30 respectively). The other five PRs had no measured additions.

The Strategus CI job runs `node ../../scripts/verify-coverage.mjs` from the installed package. In a temporary copy it checks repeatable coverage totals, adds an unimported source and breaks zero-day window validation. CI requires the test to catch the bad rule and produce failure reports. These temporary reports do not contribute to the score.

## Other suites

- Run `npx playwright test --retries=0` from plugins/sibyl, plugins/network or central/web. The shell also runs `npx playwright test -c playwright.study.config.ts` with dependencies installed in both plugins/strategus and plugins/studies. This mounts the editor in a standalone Vite fixture and simulates GraphQL persistence.
- From plugins/notebook run `npx playwright test editor-smoke kernel-smoke --project=chromium --retries=0` for a quick check. For the full browser suite, cold starts and worker reference tests, see the READMEs in tests/e2e and tests/worker-parity when available. The native R and Python jobs run builder characterization tests and compare CohortGenerator, CohortMethod and PLP with the shared R reference. Native R requires checkmate and jsonlite.
- From plugins/strategus run `npm run test:mutation`. Stryker checks PLP model defaults, imported settings, cohort parsing, outcome and risk-window validation, incidence prerequisites, date conversion and comparison subset generation. The ranges in `stryker.conf.mjs` follow declaration names. Update the markers if a declaration is renamed or moved. Inspect surviving mutations in `reports/mutation/mutation.html`. The 90% threshold is advisory on PRs and enforced on scheduled and manual runs.
