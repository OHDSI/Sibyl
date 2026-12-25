import { createPinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { GraphqlClient } from '../src/api/graphqlClient';
import { useStudiesStore } from '../src/store/useStudiesStore';
import { useStrategusStore } from '../src/store/useStrategusStore';

it('keeps a slow study response in its originating editor after the shell remounts Strategus', async () => {
  const definition = (rowId: string) => ({
    allNotebookAnalysisDefinitions: { nodes: [{
      rowId, name: 'Study ' + rowId,
      spec: { sharedResources: [], moduleSpecifications: [] },
    }] },
  });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const request = vi.spyOn(GraphqlClient.prototype, 'request')
    .mockReturnValueOnce(pending.then(() => definition('A')))
    .mockResolvedValueOnce(definition('B'));

  try {
    // Each single-spa mount installs a fresh Pinia. The old request can still resolve.
    const first = useStudiesStore(createPinia());
    const loading = first.openStudy('A');
    const pinia = createPinia();
    const second = useStudiesStore(pinia);
    const visible = useStrategusStore(pinia);
    await second.openStudy('B');
    expect(visible.studyName).toBe('Study B');
    visible.description = 'Unsaved edits';
    release();
    await loading;
    expect(second.currentRowId).toBe('B');
    expect(visible.studyName).toBe('Study B');
    expect(visible.description).toBe('Unsaved edits');
  } finally {
    request.mockRestore();
  }
});
