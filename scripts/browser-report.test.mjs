import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Reporter from './browser-report.cjs';

const reporter = fileURLToPath(new URL('./browser-report.cjs', import.meta.url));
const require = createRequire(new URL('../plugins/network/package.json', import.meta.url));

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'browser-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('real Playwright emits separate clean reports and rejects an unexpected skip', t => {
  const cwd = workspace(t);
  const summary = join(cwd, 'summary.md');
  function run(name, source) {
    writeFileSync(join(cwd, 'probe.spec.js'),
      'const {test} = require(' + JSON.stringify(require.resolve('@playwright/test')) + ');\n' + source);
    return spawnSync(process.execPath, [require.resolve('@playwright/test/cli'), 'test',
      '--reporter=' + reporter, '--workers=1', '--retries=0', '--output=' + name], {
      cwd, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
    });
  }
  const ok = run('smoke', "test('pass', () => console.log('secret-value'))");
  assert.equal(ok.status, 0, ok.stderr);
  const skipped = run('study', "test.skip('secret-value', () => {})");
  assert.equal(skipped.status, 1, skipped.stderr);
  assert.match(skipped.stderr, /Incomplete Chromium run/);
  const smoke = readFileSync(join(cwd, 'smoke/junit.xml'), 'utf8');
  const study = readFileSync(join(cwd, 'study/junit.xml'), 'utf8');
  assert.match(smoke, /tests="1" failures="0" errors="0"/);
  assert.match(study, /failure message="skipped"/);
  assert.match(readFileSync(summary, 'utf8'), /probe.spec.js:2:.*skipped/);
  assert.doesNotMatch(smoke + study + readFileSync(summary, 'utf8'), /secret-value/);
});

test('empty runs, missing results, retried and interrupted cases cannot pass', async t => {
  const outputDir = workspace(t);
  const reporter = new Reporter();
  const saved = process.env.GITHUB_STEP_SUMMARY;
  delete process.env.GITHUB_STEP_SUMMARY;
  t.after(() => { if (saved) process.env.GITHUB_STEP_SUMMARY = saved; });
  for (const statuses of [null, [], ['failed', 'passed'], ['interrupted'], ['timedOut']]) {
    const cases = statuses ? [{
      location: { file: 'test.spec.ts', line: 1, column: 2 },
      results: statuses.map(status => ({ status, duration: 50 })),
    }] : [];
    reporter.onBegin({ projects: [{ outputDir }] }, { allTests: () => cases });
    const result = await reporter.onEnd({ status: 'passed', duration: 100 });
    assert.equal(result.status, 'failed');
  }
});
