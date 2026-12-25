# Strategus round-trip reports

From `plugins/strategus`, run the fixture checks with

```sh
npm test -- tests/round-trip-deep.spec.ts tests/fidelity-guard.spec.ts
```

Each deep round-trip run replaces the ignored `coverage/round-trip/` directory.
Start with `_aggregate.json` for preservation rates and common gaps. Each
`<fixture>.diff.json` includes samples of dropped, modified and added settings.
Filtered or failed runs may leave partial results. The Coverage workflow
uploads these files under `plugins/strategus/coverage/round-trip/` in the
Strategus job's coverage artifact.

The files in `tests/__diff_reports__/` are historical snapshots. The checks
use the original fixture data and preservation thresholds. To intentionally
update the snapshots, run

```sh
npm run reports:refresh
git diff -- tests/__diff_reports__
```

The refresh copies reports only after both suites pass. Review any new
files with `git status --short tests/__diff_reports__`. Snapshots for
removed fixtures are retained until explicitly reviewed.
