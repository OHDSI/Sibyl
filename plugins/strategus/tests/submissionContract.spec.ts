// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import scenario from '../../../central/shared/tests/fixtures/submission.v1.json';
import { GraphqlClient } from '../src/api/graphqlClient';
import { useStudiesStore } from '../src/store/useStudiesStore';
import { useStrategusStore } from '../src/store/useStrategusStore';
import { serializeSpec } from '../src/services/SpecSerializer';

const { rowId, study, spec } = scenario;
function exportStudy(editor: ReturnType<typeof useStrategusStore>) {
  return serializeSpec(editor as unknown as Parameters<typeof serializeSpec>[0]);
}

beforeEach(() => { setActivePinia(createPinia()); });
afterEach(() => { vi.restoreAllMocks(); });

it('saves the incidence package once and exports it unchanged after reopening', async () => {
  const gql = vi.spyOn(GraphqlClient.prototype, 'request').mockResolvedValueOnce({
    createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId } },
  });
  const studies = useStudiesStore();
  const editor = useStrategusStore();
  studies.openNew();
  editor.studyName = study.name;
  editor.description = study.description;
  editor.enabledModules.CohortDiagnostics = false;
  editor.enabledModules.Characterization = false;
  editor.enabledModules.CohortMethod = false;
  editor.enabledModules.SCCS = false;
  editor.cohorts = [
    { cohortId: 11, cohortName: 'Exposed', cohortDefinition: '{}', role: 'Target', subjectCount: null },
    { cohortId: 22, cohortName: 'Event', cohortDefinition: '{}', role: 'Outcome', subjectCount: null },
  ];
  editor.outcomes = [{ cohortId: 22, cleanWindow: 30 }];
  editor.cohortIncidenceTars = [{
    label: 'Follow-up', riskWindowStart: 1, riskWindowEnd: 30, startAnchor: 'cohort start', endAnchor: 'cohort end',
  }];
  editor.cohortIncidenceSettings = { byAge: false, byGender: true, byYear: false, ageBreaks: [18, 65] };
  expect(await studies.saveIfChanged()).toBe(true);
  expect(studies.currentRowId).toBe(rowId);
  const saved = JSON.parse(JSON.stringify(gql.mock.calls[0][1]));
  expect(saved).toEqual({ name: study.name, description: study.description, spec });

  studies.closeEditor();
  editor.resetToDefaults();
  gql.mockResolvedValueOnce({ allNotebookAnalysisDefinitions: { nodes: [{ rowId, ...saved }] } });
  await studies.openStudy(rowId);
  expect(gql.mock.calls[1]).toEqual([expect.stringContaining('query('), { id: rowId }]);
  expect(exportStudy(editor)).toEqual(spec);
  expect(await studies.saveIfChanged()).toBe(false);
  expect(gql).toHaveBeenCalledTimes(2);
});

it.each(['another study', 'a new study', 'the list'])('ignores a late definition after switching to %s', async destination => {
  const studies = useStudiesStore();
  const editor = useStrategusStore();
  let respond!: (value: unknown) => void;
  const gql = vi.spyOn(GraphqlClient.prototype, 'request')
    .mockReturnValueOnce(new Promise(resolve => { respond = resolve; }));
  const late = studies.openStudy('old');
  if (destination === 'another study') {
    gql.mockResolvedValueOnce({ allNotebookAnalysisDefinitions: { nodes: [{ rowId, name: study.name, spec }] } });
    await studies.openStudy(rowId);
  } else if (destination === 'a new study') {
    studies.openNew();
  } else {
    studies.closeEditor();
  }
  const current = () => [studies.mode, studies.currentRowId, editor.studyName, exportStudy(editor)];
  const expected = current();
  respond({ allNotebookAnalysisDefinitions: { nodes: [{ rowId: 'old', name: 'Old', spec: { ...spec, moduleSpecifications: [] } }] } });
  await late;
  expect(current()).toEqual(expected);
});
