// @vitest-environment jsdom
// The default project environment is 'node' (no DOM globals); this file's
// migration tests need a real `localStorage`, so jsdom is opted in locally.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';

const request = vi.fn();
vi.mock('../api/graphqlClient', () => ({
  GraphqlClient: vi.fn().mockImplementation(() => ({ request })),
  defaultGraphqlEndpoint: () => 'http://g/graphql',
}));
// SpecSerializer is intentionally NOT mocked: save/delete and the legacy-migration
// path both drive the real serializeSpec against a real useStrategusStore, so the
// migration test can assert it produces a valid AnalysisSpecification.

import { useStudiesStore } from './useStudiesStore';
import { useStrategusStore } from './useStrategusStore';
import { deserializeSpec, importSpec, parseTciRestriction } from '../services/SpecDeserializer';
import type { serializeSpec as SerializeSpecFn } from '../services/SpecSerializer';
import { serializeSpec as serializeSpecFn } from '../services/SpecSerializer';

describe('useStudiesStore (GraphQL-backed)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    request.mockReset();
    localStorage.clear();
  });

  it('saveCurrent CREATEs when no rowId, tracks it, UPDATEs after', async () => {
    request.mockResolvedValueOnce({
      createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId: 'R1' } },
    });
    const s = useStudiesStore();
    const strat = useStrategusStore();
    strat.studyName = 'A';
    const rowId = await s.saveCurrent();
    expect(rowId).toBe('R1');
    expect(s.currentRowId).toBe('R1');
    expect(request.mock.calls[0][0]).toContain('createNotebookAnalysisDefinition');

    request.mockResolvedValueOnce({ updateNotebookAnalysisDefinitionByRowId: { clientMutationId: null } });
    await s.saveCurrent();
    expect(request.mock.calls[1][0]).toContain('updateNotebookAnalysisDefinitionByRowId');
  });

  it('deleteCurrent soft-deletes (patch deletedAt) then closes', async () => {
    const s = useStudiesStore();
    s.currentRowId = 'R1';
    s.mode = 'editor';
    request.mockResolvedValueOnce({ updateNotebookAnalysisDefinitionByRowId: { clientMutationId: null } });
    await s.deleteCurrent();
    const [q, vars] = request.mock.calls[0];
    expect(q).toContain('updateNotebookAnalysisDefinitionByRowId');
    expect(vars.patch).toHaveProperty('deletedAt');
    expect(s.mode).toBe('list');
    expect(s.currentRowId).toBeNull();
  });

  it('listStudies filters soft-deleted', async () => {
    request.mockResolvedValueOnce({
      allNotebookAnalysisDefinitions: {
        nodes: [
          { rowId: 'R1', name: 'A', description: '', updatedAt: '2026-01-02', deletedAt: null },
          { rowId: 'R2', name: 'B', description: '', updatedAt: '2026-01-01', deletedAt: '2026-01-03' },
        ],
      },
    });
    const out = await useStudiesStore().listStudies();
    expect(out.map((s) => s.rowId)).toEqual(['R1']);
  });

  it('listStudies migrates un-migrated legacy studies via restore→serializeSpec (valid spec)', async () => {
    // Build a REAL editor snapshot: a legacy `state` is the raw snapshot() dump,
    // NOT an AnalysisSpecification. The migration must restore it and serialize
    // into a valid spec (with sharedResources + moduleSpecifications), not write
    // the raw dump as the spec.
    const editor = useStrategusStore();
    editor.studyName = 'Legacy A';
    editor.description = 'old';
    editor.cohorts = [
      { cohortId: 1, cohortName: 'Target', role: 'Target', subjectCount: 100, cohortDefinition: '{"t":1}' },
      { cohortId: 2, cohortName: 'Comparator', role: 'Comparator', subjectCount: 90, cohortDefinition: '{"c":1}' },
    ] as never;
    editor.comparisons = [
      { targetId: 1, comparatorId: 2, indicationId: null, genderConceptIds: [8507, 8532], minAge: null, maxAge: null },
    ] as never;
    const legacyState = editor.snapshot();
    // Reset the active editor so it can't be the source of the migrated spec.
    setActivePinia(createPinia());

    localStorage.setItem(
      'strategus-plugin:studies',
      JSON.stringify([
        { name: 'Legacy A', description: 'old', state: legacyState },
        { name: 'Already migrated', description: '', serverId: 'srv-9', state: {} },
      ])
    );
    request
      .mockResolvedValueOnce({
        createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId: 'NEW1' } },
      })
      .mockResolvedValueOnce({ allNotebookAnalysisDefinitions: { nodes: [] } });

    const out = await useStudiesStore().listStudies();

    // Exactly one create (the already-migrated record is skipped) then the LIST.
    expect(request).toHaveBeenCalledTimes(2);
    const [createQuery, createVars] = request.mock.calls[0];
    expect(createQuery).toContain('createNotebookAnalysisDefinition');
    expect(createVars).toMatchObject({ name: 'Legacy A', description: 'old' });

    // The sent spec must be a valid AnalysisSpecification, not the raw snapshot.
    const spec = createVars.spec;
    expect(Array.isArray(spec.sharedResources)).toBe(true);
    expect(Array.isArray(spec.moduleSpecifications)).toBe(true);
    expect(spec).not.toHaveProperty('cohorts'); // raw-snapshot keys must be gone
    // And it round-trips through the real deserializer without throwing.
    expect(() => deserializeSpec(spec, useStrategusStore())).not.toThrow();

    expect(localStorage.getItem('strategus-plugin:studies')).toBeNull();
    expect(out).toEqual([]);
  });

  it('listStudies migration failure is swallowed and does not break listing', async () => {
    localStorage.setItem('strategus-plugin:studies', '{not json');
    request.mockResolvedValueOnce({ allNotebookAnalysisDefinitions: { nodes: [] } });

    const out = await useStudiesStore().listStudies();

    expect(out).toEqual([]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('strategus-plugin:studies')).toBeNull();
  });
});

// #3802: leaving via All Studies must not re-save (and bump updatedAt for) a
// study the user only looked at.
describe('saveIfChanged (skip unchanged saved study)', () => {
  const UPDATED = { updateNotebookAnalysisDefinitionByRowId: { clientMutationId: null } };

  // Open R1 with a spec produced by the real serializer, as the server would hold it.
  async function openSaved() {
    const { serializeSpec } = await vi.importActual<{ serializeSpec: typeof SerializeSpecFn }>(
      '../services/SpecSerializer'
    );
    setActivePinia(createPinia());
    const src = useStrategusStore();
    src.studyName = 'Study A';
    src.cohorts = [
      { cohortId: 1, cohortName: 'Target', role: 'Target', subjectCount: 10, cohortDefinition: '{"t":1}' },
    ] as never;
    const spec = serializeSpec(src as unknown as Parameters<typeof serializeSpec>[0]);
    setActivePinia(createPinia());

    request.mockResolvedValueOnce({
      allNotebookAnalysisDefinitions: { nodes: [{ rowId: 'R1', name: 'Study A', description: 'd', spec }] },
    });
    const s = useStudiesStore();
    await s.openStudy('R1');
    request.mockClear();
    return { s, strat: useStrategusStore() };
  }

  beforeEach(() => {
    request.mockReset();
  });

  it('skips the update when an opened study is unchanged', async () => {
    const { s } = await openSaved();
    expect(await s.saveIfChanged()).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('updates when metadata changed', async () => {
    const { s, strat } = await openSaved();
    strat.description = 'changed';
    request.mockResolvedValueOnce(UPDATED);
    expect(await s.saveIfChanged()).toBe(true);
    const [q, vars] = request.mock.calls[0];
    expect(q).toContain('updateNotebookAnalysisDefinitionByRowId');
    expect(vars).toMatchObject({ id: 'R1', patch: { description: 'changed' } });
  });

  it('updates when the analysis spec changed', async () => {
    const { s, strat } = await openSaved();
    strat.outcomes = [{ cohortId: 1, cleanWindow: 30 }] as never;
    request.mockResolvedValueOnce(UPDATED);
    expect(await s.saveIfChanged()).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('skips when a change was reverted', async () => {
    const { s, strat } = await openSaved();
    strat.studyName = 'Other';
    strat.studyName = 'Study A';
    expect(await s.saveIfChanged()).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('after a successful save, the saved content becomes the new baseline', async () => {
    const { s, strat } = await openSaved();
    strat.description = 'changed';
    request.mockResolvedValueOnce(UPDATED);
    await s.saveCurrent();
    request.mockClear();
    expect(await s.saveIfChanged()).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('a failed save stays dirty', async () => {
    const { s, strat } = await openSaved();
    strat.description = 'changed';
    request.mockRejectedValueOnce(new Error('network'));
    await expect(s.saveIfChanged()).rejects.toThrow('network');
    request.mockResolvedValueOnce(UPDATED);
    expect(await s.saveIfChanged()).toBe(true);
  });

  it('still creates a new (never-saved) study', async () => {
    setActivePinia(createPinia());
    const s = useStudiesStore();
    s.openNew();
    useStrategusStore().studyName = 'New';
    request.mockResolvedValueOnce({
      createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId: 'R9' } },
    });
    expect(await s.saveIfChanged()).toBe(true);
    expect(request.mock.calls[0][0]).toContain('createNotebookAnalysisDefinition');
    expect(s.currentRowId).toBe('R9');
  });
});

describe('import keeps study metadata; save requires a name', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    request.mockReset();
  });

  it('importSpec keeps name, description and dates but takes the imported design', async () => {
    const { serializeSpec } = await vi.importActual<{ serializeSpec: typeof SerializeSpecFn }>(
      '../services/SpecSerializer'
    );
    // The file being imported carries different metadata and its own dates.
    const src = useStrategusStore(createPinia());
    src.studyName = 'Imported name';
    src.description = 'imported desc';
    src.studyStartDate = '2001-01-01';
    src.studyEndDate = '2002-12-31';
    src.cohorts = [
      { cohortId: 7, cohortName: 'Imported T', role: 'Target', subjectCount: 5, cohortDefinition: '{"x":1}' },
    ] as never;
    const spec = serializeSpec(src as unknown as Parameters<typeof serializeSpec>[0]);

    const open = useStrategusStore();
    open.studyName = 'My study';
    open.description = 'mine';
    open.studyStartDate = '2015-01-01';
    open.studyEndDate = '2020-12-31';

    importSpec(spec, open as unknown as Parameters<typeof importSpec>[1]);

    expect(open.studyName).toBe('My study');
    expect(open.description).toBe('mine');
    expect(open.studyStartDate).toBe('2015-01-01');
    expect(open.studyEndDate).toBe('2020-12-31');
    expect(open.cohorts.map((c) => c.cohortId)).toEqual([7]);
  });

  it('saveCurrent rejects a blank name without calling the server', async () => {
    const s = useStudiesStore();
    s.currentRowId = 'R1';
    useStrategusStore().studyName = '   ';
    await expect(s.saveCurrent()).rejects.toThrow('Study name is required');
    expect(request).not.toHaveBeenCalled();
  });
});

// Decision D1 gate: persisting only `spec` (not the editor's live `state`) is
// lossless iff serialize -> deserialize -> serialize is a fixed point.
describe('spec round-trip is lossless (D1)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('spec survives serialize -> deserialize -> serialize unchanged', async () => {
    const { serializeSpec } = await vi.importActual<{ serializeSpec: typeof SerializeSpecFn }>(
      '../services/SpecSerializer'
    );
    const strategus = useStrategusStore();

    // Study metadata
    strategus.studyName = 'RT Gate Study';
    strategus.description = 'Exercises every serializer section for the D1 gate';
    strategus.studyStartDate = '2015-01-01';
    strategus.studyEndDate = '2020-12-31';

    // Cohorts across all roles
    strategus.cohorts = [
      { cohortId: 1, cohortName: 'Target', role: 'Target', subjectCount: 1000, cohortDefinition: '{"t":1}' },
      { cohortId: 2, cohortName: 'Comparator', role: 'Comparator', subjectCount: 900, cohortDefinition: '{"c":1}' },
      { cohortId: 3, cohortName: 'Outcome', role: 'Outcome', subjectCount: 50, cohortDefinition: '{"o":1}' },
    ];

    // Comparisons (TCI), including a real age/gender restriction and an
    // excluded-covariate override, so the subset-generation and CohortMethod/
    // SCCS covariate paths are all exercised.
    strategus.comparisons = [
      {
        targetId: 1,
        comparatorId: 2,
        indicationId: null,
        genderConceptIds: [8507],
        minAge: 18,
        maxAge: 65,
        excludedCovariateConceptIds: [12345],
      },
    ];

    // Outcomes and negative controls
    strategus.outcomes = [{ cohortId: 3, cleanWindow: 30 }];
    strategus.negativeControls = [
      { cohortId: 99, cohortName: 'NC 1', outcomeConceptId: 111, domainId: 'Condition' },
    ];
    strategus.ncOccurrenceType = 'all';
    strategus.ncDetectOnDescendants = false;

    // Time-at-risk
    strategus.timeAtRisk = [
      { label: 'On treatment', riskWindowStart: 1, startAnchor: 'cohort start', riskWindowEnd: 0, endAnchor: 'cohort end' },
    ];

    // Enable a spread of analysis modules (CohortDiagnostics/Characterization/
    // CohortIncidence/CohortMethod/SCCS are already enabled by default)
    strategus.cohortMethodSettings.analyses[0].psAdjustmentMethod = 'matching';
    strategus.cohortMethodSettings.useEmpiricalCalibration = true;
    strategus.sccsSettings.useEmpiricalCalibration = true;
    strategus.characterizationSettings.includeTargetBaseline = true;
    strategus.characterizationSettings.includeRiskFactors = true;

    // serializeSpec/deserializeSpec duck-type the store against their own
    // structural snapshot interfaces; the Pinia store satisfies them at runtime.
    const editor = strategus as unknown as Parameters<typeof serializeSpec>[0];
    const spec1 = serializeSpec(editor);
    deserializeSpec(spec1, editor as unknown as Parameters<typeof deserializeSpec>[1]);
    const spec2 = serializeSpec(editor);

    expect(spec2).toEqual(spec1);
  });
});

// Unit coverage for the TCI restriction reader that backs the D1 round-trip.
// The serializer encodes a comparison's age/gender restriction into a subset
// def's DemographicSubsetOperator entries and OMITS the gender operator when the
// TCI is unrestricted — which the UI represents as BOTH genders [8507, 8532].
// So "no gender operator" must read back as both genders, not an empty selection.
describe('parseTciRestriction (D1 gender/age read-back)', () => {
  const BOTH_GENDERS = [8507, 8532];
  const limitOp = { subsetType: 'LimitSubsetOperator', priorTime: 365, followUpTime: 1, limitTo: 'firstEver' };

  it('reads a gender-only restriction and leaves ages null', () => {
    const r = parseTciRestriction([limitOp, { subsetType: 'DemographicSubsetOperator', gender: [8507] }]);
    expect(r).toEqual({ genderConceptIds: [8507], minAge: null, maxAge: null });
  });

  it('reads an age-only restriction and defaults gender to both', () => {
    const r = parseTciRestriction([limitOp, { subsetType: 'DemographicSubsetOperator', ageMin: 18, ageMax: 65 }]);
    expect(r).toEqual({ genderConceptIds: BOTH_GENDERS, minAge: 18, maxAge: 65 });
  });

  it('reads minAge without maxAge (maxAge stays null)', () => {
    const r = parseTciRestriction([limitOp, { subsetType: 'DemographicSubsetOperator', ageMin: 40 }]);
    expect(r).toEqual({ genderConceptIds: BOTH_GENDERS, minAge: 40, maxAge: null });
  });

  it('defaults an unrestricted TCI (no demographic operator) to both genders', () => {
    const r = parseTciRestriction([limitOp]);
    expect(r).toEqual({ genderConceptIds: BOTH_GENDERS, minAge: null, maxAge: null });
  });

  it('reads combined gender + age restriction across separate operators', () => {
    const r = parseTciRestriction([
      limitOp,
      { subsetType: 'DemographicSubsetOperator', gender: [8532] },
      { subsetType: 'DemographicSubsetOperator', ageMin: 0, ageMax: 17 },
    ]);
    expect(r).toEqual({ genderConceptIds: [8532], minAge: 0, maxAge: 17 });
  });

  it('returns graceful defaults for absent/malformed operators without crashing', () => {
    expect(parseTciRestriction([])).toEqual({ genderConceptIds: BOTH_GENDERS, minAge: null, maxAge: null });
    // Non-demographic / unknown operators are ignored; malformed field types are skipped.
    const r = parseTciRestriction([
      { subsetType: 'CohortSubsetOperator', cohortIds: [7] } as unknown as Record<string, unknown>,
      { subsetType: 'DemographicSubsetOperator', gender: 'nonsense', ageMin: 'x' } as unknown as Record<string, unknown>,
      {} as unknown as Record<string, unknown>,
    ]);
    expect(r).toEqual({ genderConceptIds: BOTH_GENDERS, minAge: null, maxAge: null });
  });
});

describe('openStudy ordering and atomicity', () => {
  type Row = { rowId: string; name: string; description: string; spec: unknown; deletedAt: string | null };
  let spec: unknown;
  const row = (rowId: string, over: Partial<Row> = {}): Row => ({
    rowId, name: `Study ${rowId}`, description: '', spec, deletedAt: null, ...over,
  });
  const nodes = (...n: Row[]) => ({ allNotebookAnalysisDefinitions: { nodes: n } });
  function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    request.mockReset();
    spec = serializeSpecFn(useStrategusStore() as never);
  });

  async function openA() {
    request.mockResolvedValueOnce(nodes(row('A')));
    const s = useStudiesStore();
    expect(await s.openStudy('A')).toBe(true);
    return s;
  }

  it('applies only the newest of two overlapping opens', async () => {
    const s = useStudiesStore();
    const d1 = deferred<unknown>();
    request.mockReturnValueOnce(d1.promise).mockResolvedValueOnce(nodes(row('B')));
    const first = s.openStudy('A');
    expect(await s.openStudy('B')).toBe(true);
    d1.resolve(nodes(row('A')));
    expect(await first).toBe(false);
    expect(s.currentRowId).toBe('B');
    expect(useStrategusStore().studyName).toBe('Study B');
  });

  it('a superseded open that rejects resolves false', async () => {
    const s = useStudiesStore();
    const d1 = deferred<unknown>();
    request.mockReturnValueOnce(d1.promise).mockResolvedValueOnce(nodes(row('B')));
    const first = s.openStudy('A');
    await s.openStudy('B');
    d1.reject(new Error('net'));
    expect(await first).toBe(false);
    expect(s.currentRowId).toBe('B');
  });

  it.each([
    ['empty nodes', () => request.mockResolvedValueOnce(nodes())],
    ['soft-deleted row', () => request.mockResolvedValueOnce(nodes(row('B', { deletedAt: '2026-01-01' })))],
    ['fetch error', () => request.mockRejectedValueOnce(new Error('net'))],
  ])('%s rejects and leaves the open study intact', async (_n, arrange) => {
    const s = await openA();
    arrange();
    await expect(s.openStudy('B')).rejects.toThrow();
    expect(s.currentRowId).toBe('A');
    expect(s.mode).toBe('editor');
    expect(useStrategusStore().studyName).toBe('Study A');
  });

  it('a deserialise throw restores content, unsaved edits and the active panel', async () => {
    const s = await openA();
    const strat = useStrategusStore();
    strat.description = 'unsaved edit';
    strat.activePanel = 'cohorts';
    const snap = JSON.stringify(strat.snapshot());
    request.mockResolvedValueOnce(nodes(row('B', { spec: null })));
    await expect(s.openStudy('B')).rejects.toThrow();
    expect(JSON.stringify(strat.snapshot())).toBe(snap);
    expect(strat.activePanel).toBe('cohorts');
    expect(s.currentRowId).toBe('A');
  });

  it.each(['openNew', 'closeEditor'] as const)('%s during an open supersedes it', async (fn) => {
    const s = useStudiesStore();
    const d1 = deferred<unknown>();
    request.mockReturnValueOnce(d1.promise);
    const p = s.openStudy('A');
    s[fn]();
    d1.resolve(nodes(row('A')));
    expect(await p).toBe(false);
    expect(s.currentRowId).toBeNull();
  });

  it('a create-save that resolves after a failed switch does not adopt its id either', async () => {
    const s = useStudiesStore();
    const d1 = deferred<unknown>();
    request.mockReturnValueOnce(d1.promise).mockResolvedValueOnce(nodes());
    useStrategusStore().studyName = 'New study';
    const saving = s.saveCurrent();
    await expect(s.openStudy('B')).rejects.toThrow();
    d1.resolve({ createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId: 'R9' } } });
    expect(await saving).toBe('R9');
    expect(s.currentRowId).toBeNull();
  });

  it('a create-save that resolves after another study opened does not adopt its id', async () => {
    const s = useStudiesStore();
    const d1 = deferred<unknown>();
    request.mockReturnValueOnce(d1.promise).mockResolvedValueOnce(nodes(row('B')));
    useStrategusStore().studyName = 'New study';
    const saving = s.saveCurrent();
    await s.openStudy('B');
    d1.resolve({ createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId: 'R9' } } });
    expect(await saving).toBe('R9');
    expect(s.currentRowId).toBe('B');
    expect(useStrategusStore().studyName).toBe('Study B');
    // #23: the late create must not overwrite B's fingerprint, so unchanged B is still clean.
    expect(await s.saveIfChanged()).toBe(false);
  });
});
