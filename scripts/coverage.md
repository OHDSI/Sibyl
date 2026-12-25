# Coverage checks

The Coverage workflow runs all ten packages on changes under central or plugins, pushes to develop, nightly and on demand. Running the full matrix includes local dependents of shared packages and keeps the weighted total comparable. Each package uploads JUnit, LCOV, HTML and JSON. Missing reports fail the summary. Results Viewer remains in the denominator. Browser, native builder, Deno and mutation tests have separate results.

Run `npm run test:coverage` in each package after installing its dependencies. From the repository root run the following checks.

```sh
node --test scripts/coverage*.test.mjs
node scripts/coverage-summary.mjs
node scripts/coverage-policy.mjs . "$(git merge-base HEAD origin/develop)"
```

Package floors in `coverage-policy.mjs` are percentages rounded down to whole points. Raise them after repeatable improvements. For changed lines the check intersects the PR diff with LCOV line and branch records. Branches are attributed to their reported source line. Code without a measurable record does not contribute to either count.

Review the first ten representative PR summaries before setting the repository Actions variable `ENFORCE_CHANGED_COVERAGE=true` to require 85% of changed executable lines and 75% of changed branches. Until then only the package floors are enforced. A zero denominator is reported as unmeasurable.

## Other suites

- Run `npx playwright test --retries=0` from plugins/sibyl, plugins/network or central/web. The shell also runs `npx playwright test -c playwright.study.config.ts` with plugins/strategus installed. This mounts the editor in a standalone Vite fixture and simulates GraphQL persistence.
- From plugins/notebook run `npx playwright test editor-smoke kernel-smoke --project=chromium --retries=0`. Both use a seeded notebook and the locally installed Pyodide runtime. Older browser specs assume an empty document. The native R and Python jobs discover all builder test files including characterization and compare selected CohortMethod defaults against the same checked-in R fixture. Native R requires checkmate and jsonlite.
- From plugins/strategus run `npm run test:mutation`. Stryker checks PLP model defaults, imported settings, cohort parsing, outcome and risk-window validation, incidence prerequisites, date conversion and comparison subset generation. The ranges in `stryker.conf.mjs` follow declaration names. Update the markers if a declaration is renamed or moved. Inspect surviving mutations in `reports/mutation/mutation.html`. The 90% threshold is advisory on PRs and enforced on scheduled and manual runs.
