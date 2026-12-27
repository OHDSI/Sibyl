// Cohort access belongs to WebAPI. A denial is final.
import { hostRequest, hostAuthHeaders } from './authToken';

export interface WebApiCohortListItem {
  id: number;
  name: string;
  description?: string;
}

async function webapiFetch(id?: number): Promise<Response> {
  const request = hostRequest();
  if (id !== undefined && (!Number.isSafeInteger(id) || id < 1)) throw new Error('Invalid cohort id');
  const response = await (id === undefined ? request?.('cohorts') : request?.('cohort', { id }));
  if (response !== undefined) return response;
  const suffix = id === undefined ? '' : '/' + id;
  return fetch(location.origin + '/WebAPI/cohortdefinition' + suffix, {
    headers: hostAuthHeaders(), redirect: 'error',
  });
}

export async function fetchCohortDefinitionList(): Promise<WebApiCohortListItem[]> {
  const resp = await webapiFetch();
  if (!resp.ok) {
    throw new Error(`WebAPI cohort definition list failed: ${resp.status}`);
  }
  const body: unknown = await resp.json();
  if (!Array.isArray(body)) {
    throw new Error('WebAPI cohort definition list: unexpected response shape');
  }
  return body.filter(
    (item): item is WebApiCohortListItem =>
      typeof item === 'object' && item !== null &&
      typeof (item as { id?: unknown }).id === 'number' &&
      typeof (item as { name?: unknown }).name === 'string'
  );
}

/** Fetch a cohort definition's Circe expression as a JSON string. */
export async function fetchCohortDefinitionExpression(id: number): Promise<string> {
  const resp = await webapiFetch(id);
  if (!resp.ok) {
    throw new Error(`WebAPI cohort definition ${id} failed: ${resp.status}`);
  }
  const body: unknown = await resp.json();
  const expression = (body as { expression?: unknown })?.expression;
  if (typeof expression === 'string' && expression.trim()) return expression;
  if (expression && typeof expression === 'object') return JSON.stringify(expression);
  throw new Error(`WebAPI cohort definition ${id} has no expression`);
}
