export type Status = 'queued' | 'running' | 'cancelling' | 'cancelled' | 'failed' | 'publishing' | 'completed' | 'imported';
export interface Revision {
  studyId: string;
  revision: string;
  specificationSha256: string;
}
export interface Run extends Revision {
  id: string;
  datasetId: string;
  environment: string;
  network?: boolean;
  status: Status;
  createdAt: string;
  updatedAt: string;
  externalId?: string;
  parentId?: string;
  error?: string;
  failureStage?: 'dispatch' | 'analysis' | 'publication';
  artifactSha256?: string;
  verification?: 'integrity-checked';
}
export interface RecordData extends Run {
  version: number;
  specJson?: string;
  logs: string[];
}
export interface Ledger {
  reserve(key: string, record: RecordData): Promise<RecordData>;
  get(id: string): Promise<RecordData | undefined>;
  list(): Promise<RecordData[]>;
  advance(previous: RecordData, next: RecordData): Promise<RecordData>;
}
export interface Connection {
  execute(sql: string, params: unknown[]): Promise<unknown>;
}

// Only fixed SQL fragments and quoted text literals enter postgres_query.
// PostgreSQL standard_conforming_strings is on by default in the site database.
const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";

export function ledger(connection: Connection, site: string, owner: string): Ledger {
  const scope = `site_id = ${literal(site)} AND owner_id = ${literal(owner)}`;
  const args = `${literal(site)}, ${literal(owner)}`;
  async function query(statement: string) {
    const out = await connection.execute(`SELECT * FROM postgres_query('_config', ${literal(statement)})`, []);
    if (Array.isArray(out)) return out;
    return (out as { rows: unknown[] }).rows;
  }
  async function rows(where: string) {
    const result = await query(`SELECT document::text AS data FROM execution.runs WHERE ${scope} ${where}`);
    return result.map(row => JSON.parse((row as { data: string }).data) as RecordData);
  }
  async function get(id: string) {
    return (await rows(`AND id = ${literal(id)}::uuid`))[0];
  }
  return {
    get,
    list: () => rows('ORDER BY created_at DESC'),
    async reserve(key, record) {
      await query(`SELECT execution.reserve_run(${args}, ${literal(key)}, ${literal(JSON.stringify(record))}::jsonb)::text`);
      const run = (await rows(`AND request_key = ${literal(key)}`))[0];
      if (!run) throw new Error('Run reservation unavailable');
      return run;
    },
    async advance(previous, next) {
      await query(`SELECT execution.advance_run(${args}, ${previous.version}, ${literal(JSON.stringify(next))}::jsonb)::text`);
      const run = await get(previous.id);
      if (!run) throw new Error('Run no longer available');
      return run;
    },
  };
}
