import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { floors } from './coverage-policy.mjs';
import { exclusions, optIns } from './coverage-tools/suites.mjs';
import { lintTests } from './coverage-tools/lint.mjs';

const script = fileURLToPath(new URL('./coverage-summary.mjs', import.meta.url));
const junit = '<testsuites tests="1" failures="0" errors="0" time="1.25">' +
  '<testsuite name="index.spec.ts" tests="1" skipped="0" failures="0" errors="0">' +
  '<testcase name="works"/></testsuite></testsuites>';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'sibyl-coverage-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  function write(path, content = '') {
    writeFileSync(join(cwd, path), content);
  }
  function report(pkg) {
    const dir = 'reports/' + pkg + '/coverage/';
    mkdirSync(join(cwd, dir), { recursive: true });
    const total = pkg === 'plugins/network' ? 41 : 1;
    const counts = Object.fromEntries(['lines', 'statements', 'branches', 'functions']
      .map(metric => [metric, { covered: 1, total }]));
    write(dir + 'index.html', '<html>Coverage</html>');
    const records = Array.from({ length: total }, (_, i) =>
      'DA:' + (i + 1) + ',' + Number(!i) + '\nBRDA:' + (i + 1) + ',0,0,' + Number(!i));
    write(dir + 'lcov.info', ['SF:src/index.ts', ...records, 'end_of_record'].join('\n'));
    write(dir + 'junit.xml', junit);
    write(dir + 'coverage-summary.json', JSON.stringify({
      total: counts, ['/runner/' + pkg + '/src/index.ts']: counts,
    }));
  }
  for (const pkg of Object.keys(floors)) {
    mkdirSync(join(cwd, pkg), { recursive: true });
    write(pkg + '/package-lock.json', '{}');
    write(pkg + '/index.spec.ts');
    report(pkg);
  }
  for (const file of exclusions(optIns)) {
    mkdirSync(join(cwd, file, '..'), { recursive: true });
    write(file);
  }
  const run = () => spawnSync(process.execPath, [script, 'reports'], { cwd, encoding: 'utf8' });
  function rejects(reason) {
    const result = run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, reason);
    assert.doesNotMatch(result.stdout, /All Node packages/);
  }
  return { cwd, write, run, rejects, report };
}

test('weights coverage by executable counts and lists opt-ins separately', t => {
  const { cwd, run } = fixture(t);
  const complete = run();
  assert.equal(complete.status, 0, complete.stdout + complete.stderr);
  // Every package contributes one covered line. Network adds 40 uncovered lines.
  const count = Object.keys(floors).length;
  const expected = (100 * count / (count + 40)).toFixed(2);
  const row = complete.stdout.split('\n').find(line => line.includes('All Node packages'));
  assert.ok(row?.includes(expected + '%'), row);
  assert.ok(complete.stdout.includes('| plugins/network | 1 | 0 | 1.25 |'));
  assert.match(complete.stdout, /plugins\/network\/src\/index.ts \(40\)/);
  assert.match(complete.stdout, /Opt-in suites[^]*rD2EBootstrap.spec.ts.*WebR.*Review by/);
  for (const kernel of ['webr', 'pyodide']) {
    const file = 'plugins/notebook/tests/integration/strategus-spec-baseline-' + kernel + '.test.ts';
    rmSync(join(cwd, file), { force: true });
  }
  const migrated = run();
  assert.equal(migrated.status, 0, migrated.stdout + migrated.stderr);
  assert.doesNotMatch(migrated.stdout, /strategus-spec-baseline-/);
});

test('withholds the repository score on incomplete, inconsistent or malformed uploads', t => {
  const { cwd, write, rejects, report } = fixture(t);
  const dir = 'reports/plugins/network/coverage/';
  for (const name of ['index.html', 'junit.xml', 'lcov.info', 'coverage-summary.json']) {
    rmSync(join(cwd, dir, name));
    rejects(new RegExp(name));
    report('plugins/network');
  }
  for (const [xml, problem] of [
    [junit.replace('tests="1"', 'tests="0"'), /Zero discovered tests/],
    [junit.replace('failures="0"', 'failures="1"'), /Failed JUnit/],
    [junit.replace('skipped="0"', 'skipped="1"'), /Unexpected skipped/],
    [junit.replace('<testcase name="works"/>', '<testcase><skipped/></testcase>'), /Unexpected skipped/],
    [junit.replace('tests="1"', 'tests="2"'), /JUnit test count mismatch/],
    [junit.replace('</testsuite>', ''), /Malformed JUnit/],
  ]) {
    write(dir + 'junit.xml', xml);
    rejects(problem);
  }
  report('plugins/network');
  write(dir + 'lcov.info', 'SF:src/index.ts\nDA:1,1\nend_of_record\n');
  rejects(/Inconsistent LCOV lines/);
  write(dir + 'coverage-summary.json', '{"total":{}}');
  rejects(/Inconsistent lines total/);
});

test('exempts Markdown Trex skills packs but still checks code and lockfiles', t => {
  const { cwd, write, run, rejects } = fixture(t);
  const pkg = 'plugins/sibyl-skills';
  const manifest = { trex: { skills: [{ name: 'sibyl', dir: 'pack' }] } };
  mkdirSync(join(cwd, pkg, 'pack'), { recursive: true });
  write(pkg + '/package.json', JSON.stringify(manifest));
  write(pkg + '/pack/SKILL.md', '# Study design');
  const result = run();
  assert.equal(result.status, 0, result.stdout + result.stderr);

  const unknown = /sibyl-skills .*Unrecognized package/;
  write(pkg + '/pack/helper.ts');
  rejects(unknown);
  rmSync(join(cwd, pkg, 'pack/helper.ts'));
  write(pkg + '/package-lock.json', '{}');
  rejects(unknown);
});

test('detects missing suites, new packages without floors and a deleted lockfile', t => {
  const { cwd, write, rejects } = fixture(t);
  write('plugins/network/missing.test.ts');
  rejects(/Missing suite plugins\/network\/missing.test.ts/);
  rmSync(join(cwd, 'plugins/network/missing.test.ts'));
  mkdirSync(join(cwd, 'plugins/new'));
  write('plugins/new/package.json', '{}');
  rejects(/plugins\/new \(Unrecognized package/);
  rmSync(join(cwd, 'plugins/new/package.json'));
  write('plugins/new/package-lock.json', '{}');
  rejects(/plugins\/new \(Unrecognized package/);
  rmSync(join(cwd, 'plugins/new/package-lock.json'));
  rmSync(join(cwd, 'central/api/package-lock.json'));
  rejects(/central\/api \(missing package-lock/);
});

test('opt-in exclusions name existing files with a reason and a valid review date', () => {
  for (const file of exclusions(optIns)) assert.ok(existsSync(file), file);
  const entry = { files: ['a.test.ts'], reason: 'Real kernel', review: '2027-03-01' };
  for (const invalid of [{ reason: ' ' }, { review: '' }, { review: '2027-02-30' }, { review: '2027-01-01' }]) {
    assert.throws(() => exclusions([{ ...entry, ...invalid }], '2027-02-01'), /reason and current review date/);
  }
});

test('Vitest lint flags conditional assertions but allows conditional setup', () => {
  const file = 'plugins/demo/tests/index.test.ts';
  const lint = body => lintTests("it('works', () => { const n: number = 1; " + body + ' })', file);
  assert.deepEqual(lint('if (n) setup(); expect(n).toBe(1)'), []);
  assert.equal(lint('if (n) expect(n).toBe(1)')[0].ruleId, 'vitest/no-conditional-expect');
});
