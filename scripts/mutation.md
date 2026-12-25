# Mutation testing

## Notebook pilot

From plugins/notebook, run `npm ci`, `npm run test:mutation` and `node tests/report-mutation.mjs`. Inspect reports/mutation/mutation.html. The pilot targets the serializer and cell execution lifecycle with their existing Vitest suites. It uses a separate workflow for matching PRs, nightly and manual runs. A broken run or missing report is a failure. Scores stay advisory until at least ten runs have been reviewed for runtime, timeout rate and survivor stability. Do not pool these results with Strategus or unit coverage.

## Strategus review at 5ac8e7c

The 421-mutation run killed 411 changes through assertions and detected two reversed loops by timeout. All eight survivors were reviewed. The scheduled and manual minimum remains 90%.

| File and change | Count | Disposition |
| --- | ---: | --- |
| SpecSerializer, add a dummy cohort assignment to the empty-comparison return | 1 | Real gap. A user-defined subset makes the extra assignment observable. Compare the full assignment list. Injecting the dummy entry locally failed this assertion. |
| SpecSerializer, remove the empty-comparison fast path or make its condition false | 2 | Equivalent for empty lists. Both loops perform zero iterations, returning two empty lists. |
| SpecSerializer, remove sorting of ALL_GENDER_IDS | 1 | Equivalent for the existing sorted constant [8507, 8532]. The reversed input test still exercises sorting the input. |
| PlpModelDefaults, rename the lasso switch label | 1 | The label falls through to the identical default branch. |
| mergeSettings, relax the raw-length guard or force it true | 2 | The loop uses the same strict bound. For shorter or equal raw lists it cannot append anything. The keepRawTail option is still checked. |
| parseManualCohort, remove the numeric type check | 1 | Number.isFinite already rejects non-numbers without coercion. Existing tests cover string and infinite IDs. |
| mergeSettings, decrement either tail index | 2 timeouts | Both loops run away when a raw tail exists. Preserve process timeouts and count them separately from assertion failures. |

Review the equivalent cases again if the fallback, constants, or loop bounds change. No mutation exclusions were added.
