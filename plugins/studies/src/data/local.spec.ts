import { afterEach, expect, it, vi } from 'vitest';
import { listLocalItems } from './local';

afterEach(() => {
  vi.unstubAllGlobals();
});

function respond(notebooks: Response, studies: Response) {
  vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body));
    return Promise.resolve(query.includes('allNotebookDocuments') ? notebooks : studies);
  }));
}

const notebook = { rowId: 'n1', name: 'Notes', updatedAt: '2026-01-01' };
const study = { rowId: 's1', name: 'Study', updatedAt: '2026-01-03' };

it('combines active records by recency with the correct editor deep links', async () => {
  respond(
    Response.json({ data: { allNotebookDocuments: { nodes: [notebook, { ...notebook, deletedAt: '2026-01-02' }] } } }),
    Response.json({ data: { allNotebookAnalysisDefinitions: { nodes: [study, { ...study, deletedAt: '2026-01-04' }] } } }),
  );
  expect(await listLocalItems()).toMatchObject([
    { id: 's1', type: 'Strategus', route: '/plugins/strategus-plugin/?study=s1' },
    { id: 'n1', type: 'Notebook', route: '/plugins/notebook-plugin/?open=n1' },
  ]);
});

it('keeps studies visible if the notebook request fails', async () => {
  respond(new Response(null, { status: 503 }),
    Response.json({ data: { allNotebookAnalysisDefinitions: { nodes: [study] } } }));
  expect(await listLocalItems()).toMatchObject([{ id: 's1' }]);
});

it('keeps notebooks visible if the study query reports GraphQL errors', async () => {
  respond(Response.json({ data: { allNotebookDocuments: { nodes: [notebook] } } }),
    Response.json({ errors: [{ message: 'Unavailable' }] }));
  expect(await listLocalItems()).toMatchObject([{ id: 'n1' }]);
});
