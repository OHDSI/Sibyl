import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
before(async () => { await db.exec(await readFile(new URL('../migrations/V1__run_ledger.sql', import.meta.url), 'utf8')); });
after(() => db.close());
// Only emulate the Trex transport. Exercise the same PostgreSQL procedures, JSON
// storage, compare-and-set behavior and owner filters used by the deployed API.
export const connection = {
  async execute(sql: string) {
    const match = sql.match(/^SELECT \* FROM postgres_query\('_config', '((?:[^']|'')*)'\)$/);
    assert.ok(match);
    return db.query(match[1].replaceAll("''", "'"));
  }
};
