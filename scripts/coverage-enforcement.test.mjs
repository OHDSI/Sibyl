import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('coverage CLI applies both thresholds to executable additions in a PR', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'coverage-policy-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c',
    'user.email=test@example.org', ...args], { cwd });
  git('init', '-q');
  git('commit', '--allow-empty', '-qm', 'base');
  mkdirSync(join(cwd, 'central/api/src'), { recursive: true });
  writeFileSync(join(cwd, 'central/api/src/file.ts'), 'run();\n'.repeat(20));
  git('add', 'central');
  git('commit', '-qm', 'new code');

  const total = Object.fromEntries(['lines', 'statements', 'branches', 'functions']
    .map(metric => [metric, { covered: 100, total: 100 }]));
  for (const root of ['central', 'plugins']) {
    for (const name of readdirSync(root)) {
      if (!existsSync(join(root, name, 'package-lock.json'))) continue;
      const dir = join(cwd, root, name, 'coverage');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'coverage-summary.json'), JSON.stringify({ total }));
      writeFileSync(join(dir, 'lcov.info'), 'SF:src/unchanged.ts\nDA:1,1\nend_of_record\n');
    }
  }

  function check(lines, branches, enforce = true, base = 'HEAD^') {
    const records = ['SF:src/file.ts',
      ...Array.from({ length: 20 }, (_, i) => 'DA:' + (i + 1) + ',' + Number(i < lines)),
      ...Array.from({ length: 4 }, (_, i) => 'BRDA:1,0,' + i + ',' + Number(i < branches)),
      'end_of_record'];
    writeFileSync(join(cwd, 'central/api/coverage/lcov.info'), records.join('\n'));
    return spawnSync(process.execPath, [resolve('scripts/coverage-policy.mjs'), '.', base], {
      cwd, encoding: 'utf8', env: { ...process.env, ENFORCE_CHANGED_COVERAGE: String(enforce) },
    });
  }
  const boundary = check(17, 3);
  assert.equal(boundary.status, 0, boundary.stderr);
  assert.match(boundary.stdout, /85.00% \(17\/20\)/);
  assert.match(boundary.stdout, /75.00% \(3\/4\)/);
  assert.equal(check(16, 4).status, 1);
  assert.equal(check(20, 2).status, 1);
  assert.equal(check(16, 2, false).status, 0);
  const unchanged = check(0, 0, true, 'HEAD');
  assert.equal(unchanged.status, 0);
  assert.match(unchanged.stdout, /No measurable changes/);
});
