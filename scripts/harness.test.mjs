import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { affected, jobs, packages, classify } from './harness.mjs';

test('shared modules include downstream browser and builder checks', () => {
  assert.deepEqual(affected(['central/shared/src/schema.ts']),
    ['central/api', 'central/shared', 'central/web', 'plugins/network', 'plugins/sibyl']);
  assert.deepEqual(affected(['plugins/notebook/src/kernel.ts']),
    ['plugins/notebook', 'plugins/notebook-plugin', 'plugins/sibyl']);
  assert.deepEqual(jobs(affected(['plugins/studies/src/App.vue'])), ['browser (plugins/sibyl)']);
  assert.deepEqual(jobs(affected(['plugins/strategus/src/model.ts'])),
    ['browser (plugins/network)', 'browser (plugins/notebook)', 'browser (plugins/sibyl)', 'builders', 'mutation']);
});

test('unknown input or changes to tooling select everything', () => {
  for (const path of ['unknown/path', 'scripts/test-coverage.mjs', 'plugins/network/vite.config.ts',
    'plugins/notebook/package-lock.json', '.github/workflows/quality.yml']) {
    assert.deepEqual(affected(['central/web/src/x.ts', path]), packages);
  }
});

test('runner reports failures without copying assertion output or credentials', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'harness-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['central/api/coverage', 'plugins']) mkdirSync(join(cwd, dir), { recursive: true });
  writeFileSync(join(cwd, 'central/api/package-lock.json'), '{}');
  const summary = join(cwd, 'summary');
  const cmd = (bin, ...args) => spawnSync(bin, args, {
    cwd, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
  });
  cmd('git', 'init', '-q');
  cmd('git', '-c', 'user.name=Test', '-c', 'user.email=ci@example.org', 'commit', '--allow-empty', '-qm', 'test');
  const runner = resolve('scripts/harness.mjs');
  assert.notEqual(cmd(process.execPath, runner, 'install', 'central/api').status, 0);
  writeFileSync(join(cwd, 'central/api/package.json'), JSON.stringify({ scripts: { 'test:coverage': 'node fail.cjs' } }));
  writeFileSync(join(cwd, 'central/api/fail.cjs'),
    "require('node:fs').writeFileSync('coverage/junit.xml', '<failure>secret-value</failure>'); process.exitCode = 1");
  assert.notEqual(cmd(process.execPath, runner, 'run', 'central/api').status, 0);
  const output = readFileSync(summary, 'utf8');
  assert.match(output, /setup failure/);
  assert.match(output, /test failure/);
  assert.match(output, /node scripts\/harness.mjs run central\/api/);
  assert.doesNotMatch(output, /secret-value/);
  assert.equal(classify('run', { status: 0 }), 'missing JUnit');
  assert.equal(classify('run', { status: 1 }), 'runner failure');
  assert.equal(classify('run', { status: 1 }, '<failure>TimeoutError</failure>'), 'test timeout');
});
