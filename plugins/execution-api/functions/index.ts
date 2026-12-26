import { configuration, executionApi } from '../src/api.ts';
import { ledger, type Connection } from '../src/ledger.ts';
import { prefect } from '../src/prefect.ts';
import { validateArchive } from '../src/results.ts';

declare const Trex: {
  databaseManager(): {
    getConnection(...args: unknown[]): { connection: Connection };
  };
};

const env = (key: string) => Deno.env.get(key)?.trim() ?? '';
const root = env('SIBYL_RESULTS_DIR') || '/data/sibyl/results';
function path(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid run ID');
  return root + '/' + id + '.zip';
}
Deno.serve(executionApi(configuration(env), {
  ledger: (site, owner) => ledger({
    execute(sql, params) {
      const db = Trex.databaseManager().getConnection('memory', 'main', 'main', 'main', {});
      return db.connection.execute(sql, params);
    },
  }, site, owner),
  prefect: prefect(env('PREFECT_API_URL')),
  artifacts: {
    validate: validateArchive,
    async read(id) {
      const info = await Deno.lstat(path(id));
      if (!info.isFile || info.size > 256 * 1024 * 1024) throw Error('Invalid archive');
      return new Blob([await Deno.readFile(path(id))]);
    },
    async save(id, blob) {
      await Deno.mkdir(root, { recursive: true });
      await Deno.writeFile(path(id), blob.stream(), { createNew: true, mode: 0o600 });
    },
    remove: (id) => Deno.remove(path(id)),
  },
}));
