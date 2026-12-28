import { defineStore, createPinia, getActivePinia, setActivePinia } from 'pinia';
import { ref, computed } from 'vue';
import { GraphqlClient, defaultGraphqlEndpoint } from '../api/graphqlClient';
import { deserializeSpec } from '../services/SpecDeserializer';
import { serializeSpec } from '../services/SpecSerializer';
import { useStrategusStore as useEditorStore } from './useStrategusStore';
import type { AnalysisSpecification } from '../models/AnalysisSpec';

// Fetch a single server-stored definition by our uuid PK. PostGraphile exposes
// the uuid `id` column as `rowId` (the `id` field is the opaque Node global id),
// so we select it via the list query's `condition: { rowId }` form rather than the
// single-fetch `notebookAnalysisDefinition(id:)` which wants the Node id.
const LIST_DEFINITIONS = `query {
  allNotebookAnalysisDefinitions(orderBy: UPDATED_AT_DESC) {
    nodes { rowId name description updatedAt deletedAt }
  }
}`;

const getDefinition = (fields: string) => `query($id: UUID!) {
  allNotebookAnalysisDefinitions(condition: { rowId: $id }) {
    nodes { rowId updatedAt deletedAt ${fields} }
  }
}`;

const GET_DEFINITION = getDefinition('name description spec');

// Schema-prefixed PostGraphile mutations for notebook.analysis_definition
// (verified live: create/updateByRowId, *Patch arg). Update uses the generic
// patch input so both a partial field save and a soft-delete (`deletedAt`
// only) go through the same mutation string.
const CREATE_DEFINITION = `mutation($name: String!, $description: String!, $spec: JSON!) {
  createNotebookAnalysisDefinition(input: { notebookAnalysisDefinition: { name: $name, description: $description, spec: $spec } }) {
    notebookAnalysisDefinition { rowId updatedAt }
  }
}`;
const UPDATE_DEFINITION = `mutation($id: UUID!, $patch: NotebookAnalysisDefinitionPatch!) {
  updateNotebookAnalysisDefinitionByRowId(input: { rowId: $id, notebookAnalysisDefinitionPatch: $patch }) {
    notebookAnalysisDefinition { rowId updatedAt }
  }
}`;

type Mutation = { notebookAnalysisDefinition: { rowId: string; updatedAt?: string } | null } | null;
function verify(result: Mutation, id?: string) {
  const row = result?.notebookAnalysisDefinition;
  if (!row?.rowId || (id && row.rowId !== id)) throw Error('Study write was not confirmed');
  return row;
}

interface ServerDefinition {
  revisionNumber?: number;
  updatedAt?: string;
  deletedAt?: string;
  rowId: string;
  name: string;
  description: string;
  spec: AnalysisSpecification;
}

interface ServerSummaryNode {
  rowId: string;
  name: string;
  description: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface StudySummary {
  rowId: string;
  name: string;
  description: string;
  updatedAt: string;
}

/** Shape of a study record from the retired localStorage persistence, kept
 * only to drive the one-time migration below. */
interface LegacyStudyRecord {
  name?: string;
  description?: string;
  serverId?: string;
  state?: Record<string, unknown>;
}

const LEGACY_STORAGE_KEY = 'strategus-plugin:studies';

export type PluginMode = 'list' | 'editor';

export const useStudiesStore = defineStore('strategus-studies', () => {
  // Every shell mount gets its own Pinia instance. A later mount can be active
  // when an earlier request resolves, so retain the originating editor.
  const editorPinia = getActivePinia();
  const useStrategusStore = () => useEditorStore(editorPinia);
  const draftId = ref(crypto.randomUUID());
  const mode = ref<PluginMode>('list');
  const currentRowId = ref<string | null>(null);
  const savedFingerprint = ref<string | null>(null);
  const dirty = computed(() => mode.value === 'editor' && savedFingerprint.value !== fingerprint(buildPayload()));
  const lastSavedAt = ref<string>();
  const saving = ref(false);
  // Only the latest navigation may hydrate the shared editor.
  let openGeneration = 0;

  function buildPayload(): { name: string; description: string; spec: AnalysisSpecification } {
    const strategus = useStrategusStore();
    const name = (strategus.studyName || '').trim();
    const description = strategus.description || '';
    const spec = serializeSpec(strategus as unknown as Parameters<typeof serializeSpec>[0]);
    return { name, description, spec };
  }

  // serializeSpec is deterministic, so equal editor content gives an equal string.
  function fingerprint(payload: ReturnType<typeof buildPayload>): string {
    return JSON.stringify(payload);
  }

  let migrated = false;

  // One-time best-effort migration of studies persisted under the old
  // localStorage scheme to server-backed analysis_definition rows. Any record
  // that already carries a serverId was migrated previously and is skipped.
  // Failures (bad JSON, network) must never block listing, so this swallows
  // all errors and keeps failed records for the next session.
  async function migrateLegacyLocalStorage(): Promise<void> {
    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return;
      const failed: LegacyStudyRecord[] = [];

      const records: unknown = JSON.parse(raw);
      if (!Array.isArray(records)) return;

      const gql = new GraphqlClient(defaultGraphqlEndpoint());
      for (const rec of records as LegacyStudyRecord[]) {
        if (!rec || typeof rec !== 'object' || rec.serverId) continue;
        try {
          const name = (typeof rec.name === 'string' && rec.name.trim()) || 'Untitled study';
          const description = typeof rec.description === 'string' ? rec.description : '';
          // A legacy `state` is the raw editor snapshot, NOT an AnalysisSpecification.
          // Restore it onto an isolated store (its own pinia, so the live editor is
          // untouched) and run it through serializeSpec to produce a valid spec.
          const active = getActivePinia();
          let spec: AnalysisSpecification;
          try {
            const scratch = useEditorStore(createPinia());
            scratch.restore(rec.state ?? {});
            spec = serializeSpec(scratch);
          } finally {
            setActivePinia(active);
          }
          const result = await gql.request<{createNotebookAnalysisDefinition: Mutation}>(CREATE_DEFINITION, {name, description, spec});
          verify(result.createNotebookAnalysisDefinition);
        } catch {
          failed.push(rec);
        }
      }
      if (failed.length) localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(failed));
      else localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // best-effort; a failed migration must not break listing
    }
  }

  async function listStudies(): Promise<StudySummary[]> {
    if (!migrated) {
      migrated = true;
      await migrateLegacyLocalStorage();
    }

    const gql = new GraphqlClient(defaultGraphqlEndpoint());
    const data = await gql.request<{ allNotebookAnalysisDefinitions: { nodes: ServerSummaryNode[] } }>(
      LIST_DEFINITIONS
    );
    return data.allNotebookAnalysisDefinitions.nodes
      .filter((n) => n.deletedAt == null)
      .map((n) => ({ rowId: n.rowId, name: n.name, description: n.description, updatedAt: n.updatedAt }));
  }

  /**
   * Fetch a server-stored analysis definition by its rowId (uuid) over GraphQL
   * and hydrate the strategus editor with it, then switch into editor mode.
   */
  async function openStudy(rowId: string): Promise<void> {
    const generation = ++openGeneration;
    const gql = new GraphqlClient(defaultGraphqlEndpoint());
    const data = await gql.request<{ allNotebookAnalysisDefinitions: { nodes: ServerDefinition[] } }>(
      GET_DEFINITION,
      { id: rowId }
    );
    if (generation !== openGeneration) return;
    const def = data.allNotebookAnalysisDefinitions.nodes[0];
    if (!def || def.deletedAt) return;

    const strategus = useStrategusStore();
    deserializeSpec(def.spec, strategus as unknown as Parameters<typeof deserializeSpec>[1]);
    if (typeof def.name === 'string' && def.name) strategus.studyName = def.name;
    if (typeof def.description === 'string') strategus.description = def.description;

    lastSavedAt.value = def.updatedAt;
    currentRowId.value = rowId;
    savedFingerprint.value = fingerprint(buildPayload());
    mode.value = 'editor';
  }

  function openNew(): void {
    draftId.value = crypto.randomUUID();
    openGeneration++;
    currentRowId.value = null;
    lastSavedAt.value = undefined;
    savedFingerprint.value = null;
    mode.value = 'editor';
  }

  function closeEditor(): void {
    openGeneration++;
    currentRowId.value = null;
    lastSavedAt.value = undefined;
    savedFingerprint.value = null;
    mode.value = 'list';
  }

  async function revisionPatch(gql: GraphqlClient, id: string) {
    if (!lastSavedAt.value) return {};
    type Definition = { allNotebookAnalysisDefinitions: { nodes: ServerDefinition[] } };
    const withVersion = getDefinition('revisionNumber');
    let data: Definition;
    try {
      data = await gql.request<Definition>(withVersion, { id });
    } catch (e) {
      // Old deployments have no revision column. Retry only this read, never a write.
      if (!(e instanceof Error && /Cannot query field "revisionNumber"/.test(e.message))) throw e;
      data = await gql.request<Definition>(GET_DEFINITION, { id });
    }
    const row = data.allNotebookAnalysisDefinitions.nodes[0];
    if (!row || row.deletedAt || row.updatedAt !== lastSavedAt.value) {
      throw Error('Another editor changed this study. Export your changes before reopening.');
    }
    return row.revisionNumber === undefined ? {} : { revisionNumber: row.revisionNumber };
  }

  /**
   * Persist the open study to the server: create when there's no
   * currentRowId, else update the existing definition by rowId. The returned
   * rowId is tracked as currentRowId so a later save updates the same
   * definition instead of creating a duplicate.
   */
  async function saveCurrent(): Promise<string> {
    if (saving.value) throw Error('A save is already in progress');
    const generation = openGeneration;
    const id = currentRowId.value;
    const sent = fingerprint(buildPayload());
    const { name, description, spec } = JSON.parse(sent);
    if (!name) throw Error('Study name is required');
    const gql = new GraphqlClient(defaultGraphqlEndpoint());
    saving.value = true;
    try {
      const revision = id ? await revisionPatch(gql, id) : {};
      if (generation !== openGeneration) throw Error('The open study changed');
      const row = id
        ? verify((await gql.request<{updateNotebookAnalysisDefinitionByRowId: Mutation}>(UPDATE_DEFINITION, {
          id, patch: { ...revision, name, description, spec, updatedAt: new Date().toISOString() },
        })).updateNotebookAnalysisDefinitionByRowId, id)
        : verify((await gql.request<{createNotebookAnalysisDefinition: Mutation}>(CREATE_DEFINITION,
          { name, description, spec })).createNotebookAnalysisDefinition);
      if (generation !== openGeneration) throw Error('The open study changed');
      lastSavedAt.value = row.updatedAt;
      currentRowId.value = row.rowId;
      savedFingerprint.value = sent;
      if (sent !== fingerprint(buildPayload())) throw Error('New edits remain unsaved');
      return row.rowId;
    } finally {
      saving.value = false;
    }
  }

  /**
   * Save unless the open study is persisted and unchanged since it was opened
   * or last saved. Skipping keeps its updatedAt (and list position) intact.
   * Returns whether a save happened.
   */
  async function saveIfChanged(): Promise<boolean> {
    if (currentRowId.value && savedFingerprint.value !== null && fingerprint(buildPayload()) === savedFingerprint.value) {
      return false;
    }
    await saveCurrent();
    return true;
  }

  /** Soft-delete the open study on the server (patch `deletedAt`), then return to the list. */
  async function deleteCurrent(): Promise<void> {
    if (currentRowId.value) {
      const gql = new GraphqlClient(defaultGraphqlEndpoint());
      const id = currentRowId.value;
      const generation = openGeneration;
      const revision = await revisionPatch(gql, id);
      if (generation !== openGeneration) throw Error('The open study changed');
      const result = await gql.request<{updateNotebookAnalysisDefinitionByRowId: Mutation}>(UPDATE_DEFINITION, {
        id,
        patch: { ...revision, deletedAt: new Date().toISOString() },
      });
      verify(result.updateNotebookAnalysisDefinitionByRowId, id);
      if (generation !== openGeneration) return;
    }
    closeEditor();
  }

  return {
    draftId,
    lastSavedAt,
    dirty,
    saving,
    mode,
    currentRowId,
    listStudies,
    openStudy,
    openNew,
    closeEditor,
    saveCurrent,
    saveIfChanged,
    deleteCurrent,
  };
});
