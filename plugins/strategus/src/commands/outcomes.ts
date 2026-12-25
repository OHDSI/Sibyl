import type { OutcomeEntry } from '../store/useStrategusStore';

// Both manual edits and reviewed commands keep an existing clean window.
export function syncOutcomeEntry(outcomes: OutcomeEntry[], cohortId: number, add: boolean): OutcomeEntry[] {
  const present = outcomes.some(row => row.cohortId === cohortId);
  if (present === add) return outcomes;
  return add
    ? [...outcomes, { cohortId, cleanWindow: 365 }]
    : outcomes.filter(row => row.cohortId !== cohortId);
}
