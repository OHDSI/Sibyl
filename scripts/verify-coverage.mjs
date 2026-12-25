// Run from plugins/strategus after npm ci. The production checkout stays untouched.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(join(tmpdir(), 'sibyl-validation-'));
const runner = fileURLToPath(new URL('./test-coverage.mjs', import.meta.url));

function check(expectedFailures) {
  const result = spawnSync(process.execPath, [
    runner, 'tests/store.spec.ts', '-t', 'accepts zero clean days', '--maxWorkers=1',
  ], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, expectedFailures ? 1 : 0, result.stdout + result.stderr);
  const junit = readFileSync(join(root, 'coverage/junit.xml'), 'utf8');
  assert.match(junit, new RegExp('<testsuites [^>]*failures="' + expectedFailures + '"'));
  assert.match(junit, /accepts zero clean days/);
  const report = JSON.parse(readFileSync(join(root, 'coverage/coverage-summary.json')));
  const unused = report[join(root, 'src/unimported.ts')].lines;
  assert.ok(unused.total > 0 && unused.covered === 0);
  return Object.fromEntries(['lines', 'statements', 'functions', 'branches']
    .map(key => [key, report.total[key].total]));
}

try {
  for (const path of ['src', 'package.json', 'vitest.config.mts', 'tests/store.spec.ts']) {
    cpSync(path, join(root, path), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'dir');
  writeFileSync(join(root, 'src/unimported.ts'), 'export const unused = () => 42;\n');
  const first = check(0);
  assert.deepEqual(check(0), first, 'Identical inputs must have identical coverage totals');

  const file = join(root, 'src/store/validation.ts');
  const original = readFileSync(file, 'utf8');
  assert.match(original, /o\.cleanWindow < 0/);
  writeFileSync(file, original.replace('o.cleanWindow < 0', 'o.cleanWindow <= 0'));
  check(1);
  console.log('Verified stable totals, unimported code, failure reports and detection of an invalid zero-day rule.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
