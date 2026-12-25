import { beforeEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import CohortsPanel from '../src/views/CohortsPanel.vue';
import OutcomesPanel from '../src/views/OutcomesPanel.vue';
import ComparisonsPanel from '../src/views/ComparisonsPanel.vue';
import { choose, render, seedCohorts, root, store, clickAction, inputValue, dialog, setNumbers } from './panelFixture';

beforeEach(() => {
  // The picker requests the catalog on mount, even when the dialog is closed.
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
});

function actionDisabled(label: string) {
  return Array.from(dialog().querySelectorAll('button')).find(b => b.textContent?.trim() === label)!.disabled;
}

it('keeps outcome windows synchronized with cohort role changes', async () => {
  seedCohorts();
  await render(CohortsPanel);
  await choose(root, 0, 'Outcome');
  expect(store.outcomes).toEqual([{ cohortId: 47, cleanWindow: 0 }, { cohortId: 12, cleanWindow: 365 }]);
  await choose(root, 1, 'Comparator');
  expect(store.outcomes).toEqual([{ cohortId: 12, cleanWindow: 365 }]);
  expect(store.cohorts.map(c => c.role)).toEqual(['Outcome', 'Comparator']);
});

it('requires both comparison roles and stores restrictions by cohort and concept ID', async () => {
  seedCohorts();
  store.cohorts.push(
    { ...store.cohorts[0], cohortId: 76, cohortName: 'Alternative', role: 'Comparator' },
    { ...store.cohorts[0], cohortId: 94, cohortName: 'Diabetes', role: 'Indication' },
  );
  await render(ComparisonsPanel);
  await clickAction(root, 'Add Comparison');
  expect(actionDisabled('Add')).toBe(true);
  await choose(dialog(), 0, 'Exposed');
  expect(actionDisabled('Add')).toBe(true);
  await choose(dialog(), 1, 'Alternative');
  await choose(dialog(), 2, 'Diabetes');
  await choose(dialog(), 3, 'Male');
  await setNumbers(dialog(), [18, 65]);
  await inputValue(dialog().querySelector<HTMLInputElement>('.v-text-field:not(.v-select) input[type=text]')!, '123, invalid, 456');
  await clickAction(dialog(), 'Add');
  expect(store.comparisons).toEqual([{
    targetId: 12, comparatorId: 76, indicationId: 94, genderConceptIds: [8532],
    minAge: 18, maxAge: 65, excludedCovariateConceptIds: [123, 456],
  }]);
  expect(root.textContent).toContain('18–65');
  expect(root.textContent).toContain('Diabetes');
  await clickAction(root, 'Edit');
  await setNumbers(dialog(), [20, 70]);
  await clickAction(dialog(), 'Cancel');
  expect(store.comparisons[0]).toMatchObject({ minAge: 18, maxAge: 65 });
  await clickAction(root, 'Edit');
  for (const field of dialog().querySelectorAll<HTMLInputElement>('input[type=number]')) await inputValue(field, '');
  await clickAction(dialog(), 'Save');
  expect(store.comparisons).toMatchObject([{ minAge: null, maxAge: null, excludedCovariateConceptIds: [123, 456] }]);
  expect(root.textContent).toContain('Any');
  await clickAction(root, 'Delete');
  expect(store.comparisons).toEqual([]);
  expect(root.textContent).toContain('No comparisons yet.');
});

it('expands negative controls, removes only the selected control and applies detection settings', async () => {
  store.negativeControls = Array.from({ length: 10 }, (_, index) => ({
    cohortId: index + 1, cohortName: 'Control ' + (index + 1), outcomeConceptId: 100 + index,
  }));
  store.ncOccurrenceType = 'first';
  const descendants = store.ncDetectOnDescendants;
  await render(OutcomesPanel);
  const chip = (name: string) => Array.from(root.querySelectorAll<HTMLElement>('.v-chip')).find(c => c.textContent?.trim() === name);
  expect(chip('Control 9')).toBeUndefined();
  chip('+2 more')!.click();
  await nextTick();
  chip('Control 9')!.querySelector<HTMLElement>('.v-chip__close')!.click();
  await nextTick();
  expect(store.negativeControls.map(c => c.cohortId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10]);
  root.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
  await choose(root, 0, 'All occurrences');
  expect(store.ncDetectOnDescendants).toBe(!descendants);
  expect(store.ncOccurrenceType).toBe('all');
});

it('edits orphan outcome names and clean windows without renaming linked cohorts', async () => {
  seedCohorts();
  store.outcomes.push({ cohortId: 128, cleanWindow: 90 });
  await render(OutcomesPanel);
  expect(root.textContent).toContain('Stroke');
  expect(root.textContent).toContain('Cohort 128');
  const names = root.querySelectorAll<HTMLInputElement>('input[placeholder="Outcome name"]');
  expect(names).toHaveLength(1);
  await inputValue(names[0], 'Hospitalization');
  await setNumbers(root, [30, 180]);
  expect(store.outcomes).toEqual([
    { cohortId: 47, cleanWindow: 30 },
    { cohortId: 128, cleanWindow: 180, outcomeName: 'Hospitalization' },
  ]);
  expect(root.textContent).toContain('Hospitalization');
});

it('prevents incomplete negative controls and resets a cancelled draft', async () => {
  await render(OutcomesPanel);
  await clickAction(root, 'Add Negative Control');
  await setNumbers(dialog(), [43, 121]);
  expect(actionDisabled('Add')).toBe(true);
  await inputValue(dialog().querySelector('input[type=text]')!, 'Control');
  expect(actionDisabled('Add')).toBe(false);
  await inputValue(dialog().querySelector('input[type=number]')!, '');
  expect(actionDisabled('Add')).toBe(true);
  await clickAction(dialog(), 'Cancel');
  await clickAction(root, 'Add Negative Control');
  expect(Array.from(dialog().querySelectorAll('input'), field => field.value)).toEqual(['', '', '']);
  expect(store.negativeControls).toEqual([]);
});

it('loads only the selected cohort expression and allows a retry after a failed fetch', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json([{ id: 12, name: 'Exposed' }, { id: 47, name: 'Stroke' }]))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ expression: { ConceptSets: [] } }));
  vi.stubGlobal('fetch', request);
  await render(CohortsPanel);
  await clickAction(root, 'Add Cohort');
  const rows = () => dialog().querySelectorAll<HTMLElement>('tbody tr');
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  const search = dialog().querySelector('input')!;
  await inputValue(search, 'sTRO');
  expect(rows()).toHaveLength(1);
  expect(rows()[0].textContent).toContain('Stroke');
  await inputValue(search, '12');
  expect(rows()[0].textContent).toContain('Exposed');
  expect(request).toHaveBeenCalledTimes(1);
  // A double click while the expression request is pending must not trigger a second fetch.
  rows()[0].click();
  rows()[0].click();
  await vi.waitFor(() => expect(dialog().querySelector('[data-test=select-error]')?.textContent).toContain('Exposed'));
  expect(store.cohorts).toEqual([]);
  await clickAction(rows()[0], 'Exposed');
  await vi.waitFor(() => expect(store.cohorts).toEqual([{
    cohortId: 12, role: 'Target', cohortName: 'Exposed', subjectCount: null,
    cohortDefinition: '{"ConceptSets":[]}',
  }]));
  expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    '/WebAPI/cohortdefinition', '/WebAPI/cohortdefinition/12', '/WebAPI/cohortdefinition/12',
  ]);
});

it('applies independent cohort memberships and demographic filters to a named subset', async () => {
  seedCohorts();
  store.cohortSubsetDefinitions = [{ id: 1012, name: 'Existing', operators: [] }];
  await render(CohortsPanel);
  await clickAction(root, 'Add Subset Definition');
  expect(actionDisabled('Save')).toBe(true);
  await inputValue(dialog().querySelector('input')!, 'Restricted');
  await clickAction(dialog(), 'Add Operator');
  await clickAction(dialog(), 'Add Operator');
  await clickAction(dialog(), 'Add Operator');
  const operators = dialog().querySelectorAll<HTMLElement>('.operator-card');
  await setNumbers(operators[0], [120, 30]);
  await choose(operators[0], 1, 'Last ever');
  const dates = operators[0].querySelectorAll<HTMLInputElement>('input[placeholder=YYYY-MM-DD]');
  await inputValue(dates[0], '2020-01-01');
  await inputValue(dates[1], '2023-12-31');
  await choose(operators[1], 0, 'Demographic (age, gender)');
  await setNumbers(operators[1], [45, 70]);
  await choose(operators[1], 1, 'Female (8532)');
  await choose(operators[2], 0, 'Cohort membership');
  await choose(operators[2], 1, 'Stroke (47)');
  operators[2].querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
  await clickAction(dialog(), 'Save');
  expect(store.cohortSubsetDefinitions[1]).toMatchObject({
    id: 1013, name: 'Restricted', operators: [
      { type: 'LimitSubsetOperator', priorTime: 120, followUpTime: 30, limitTo: 'lastEver',
        calendarStartDate: '2020-01-01', calendarEndDate: '2023-12-31' },
      { type: 'DemographicSubsetOperator', ageMin: 45, ageMax: 70, gender: [8532] },
      { type: 'CohortSubsetOperator', cohortIds: [47], negate: true },
    ],
  });
});

it('removes empty subset assignments and cleans up only the deleted cohort', async () => {
  seedCohorts();
  store.cohortSubsetDefinitions = [
    { id: 1012, name: 'First', operators: [] }, { id: 1022, name: 'Second', operators: [] },
  ];
  await render(CohortsPanel);
  const boxes = root.querySelectorAll<HTMLInputElement>('table input[type=checkbox]');
  for (const i of [0, 1, 2]) {
    boxes[i].click();
    await nextTick();
  }
  expect(store.cohortSubsetAssignments).toEqual([
    { cohortId: 12, subsetIds: [1012, 1022] }, { cohortId: 47, subsetIds: [1012] },
  ]);
  boxes[0].click();
  boxes[2].click();
  await nextTick();
  expect(store.cohortSubsetAssignments).toEqual([{ cohortId: 12, subsetIds: [1022] }]);
  boxes[2].click();
  await nextTick();
  await clickAction(root, 'Remove cohort');
  expect(store.cohortSubsetAssignments).toEqual([{ cohortId: 47, subsetIds: [1012] }]);
});

it('recovers from invalid manual cohort JSON and clears the draft after import', async () => {
  await render(CohortsPanel);
  await clickAction(root, 'Add Cohort');
  const editor = () => dialog().querySelector<HTMLTextAreaElement>('[data-test=manual-json] textarea')!;
  await vi.waitFor(() => expect(editor()).toBeTruthy());
  const paste = async (text: string) => {
    editor().value = text;
    editor().dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
  };
  expect(actionDisabled('Add')).toBe(true);
  await paste('{');
  await clickAction(dialog(), 'Add');
  expect(dialog().querySelector('[data-test=manual-error]')?.textContent).toContain('Invalid JSON');
  expect(store.cohorts).toEqual([]);
  const json = '{"name":"Original","expression":{"ConceptSets":[]}}';
  await paste(json);
  const override = () => dialog().querySelector<HTMLInputElement>('[data-test=manual-name] input')!;
  await inputValue(override(), '  Exposed  ');
  await clickAction(dialog(), 'Add');
  expect(store.cohorts).toMatchObject([{ cohortId: 1, cohortName: 'Exposed', cohortDefinition: json }]);
  await clickAction(root, 'Add Cohort');
  expect(editor().value).toBe('');
  expect(override().value).toBe('');
  await paste(json);
  await clickAction(dialog(), 'Add');
  expect(store.cohorts[1]).toMatchObject({ cohortId: 2, cohortName: 'Original' });
});

it('discards operator edits on cancel and saves only the remaining operators on confirmation', async () => {
  const limit = { type: 'LimitSubsetOperator' as const, priorTime: 365, followUpTime: 30 };
  const age = { type: 'DemographicSubsetOperator' as const, ageMin: 18, ageMax: 65 };
  store.cohortSubsetDefinitions = [{ id: 1011, name: 'Eligibility', operators: [{ ...limit }, { ...age }] }];
  await render(CohortsPanel);
  await clickAction(root, 'Edit subset');
  await clickAction(dialog(), 'Remove operator');
  await setNumbers(dialog(), [21, 80]);
  await clickAction(dialog(), 'Cancel');
  expect(store.cohortSubsetDefinitions[0].operators).toEqual([limit, age]);
  await clickAction(root, 'Edit subset');
  await clickAction(dialog(), 'Remove operator');
  await clickAction(dialog(), 'Save');
  expect(store.cohortSubsetDefinitions[0].operators).toEqual([age]);
});
