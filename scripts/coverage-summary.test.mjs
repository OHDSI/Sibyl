import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./coverage-summary.mjs', import.meta.url));

test('requires every package and weights coverage by executable counts', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'sibyl-coverage-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = () => spawnSync(process.execPath, [script, 'reports'], { cwd, encoding: 'utf8' });
  for (const pkg of ['central/api', 'plugins/network']) {
    mkdirSync(join(cwd, pkg), { recursive: true });
    writeFileSync(join(cwd, pkg, 'package-lock.json'), '{}');
  }

  function report(pkg, covered, total) {
    const dir = join(cwd, 'reports', pkg, 'coverage');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), '<html>Coverage</html>');
    writeFileSync(join(dir, 'lcov.info'), 'SF:src/index.ts\nDA:1,1\nend_of_record\n');
    writeFileSync(join(dir, 'junit.xml'), '<testsuites tests="3" failures="0" errors="0" time="1.25"><testsuite skipped="1"/></testsuites>');
    const counts = Object.fromEntries(['lines', 'statements', 'branches', 'functions']
      .map(metric => [metric, { covered, total }]));
    writeFileSync(join(dir, 'coverage-summary.json'), JSON.stringify({
      total: counts,
      ['/runner/' + pkg + '/src/index.ts']: counts,
    }));
  }

  report('central/api', 1, 1);
  const partial = run();
  assert.equal(partial.status, 1);
  assert.match(partial.stdout, /Missing reports for plugins\/network/);
  assert.doesNotMatch(partial.stdout, /All Node packages/);

  report('plugins/network', 1, 9);
  const complete = run();
  assert.equal(complete.status, 0, complete.stderr);
  assert.match(complete.stdout, /All Node packages.*20\.00%/);
  assert.ok(complete.stdout.includes('| plugins/network | 3 | 1 | 1.25 |'));
  for (const name of ['index.html', 'junit.xml', 'lcov.info', 'coverage-summary.json']) {
    const path = join(cwd, 'reports/plugins/network/coverage', name);
    rmSync(path);
    const incomplete = run();
    assert.equal(incomplete.status, 1);
    assert.ok(incomplete.stdout.includes(name));
    assert.doesNotMatch(incomplete.stdout, /All Node packages/);
    report('plugins/network', 1, 9);
  }
  writeFileSync(join(cwd, 'reports/plugins/network/coverage/junit.xml'),
    '<testsuites tests="2" failures="1" errors="0" time="2"></testsuites>');
  const failed = run();
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.stdout, /All Node packages/);
  assert.match(complete.stdout, /plugins\/network\/src\/index.ts \(8\)/);
});
