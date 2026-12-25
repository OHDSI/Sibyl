import { DOMParser } from '@xmldom/xmldom';
import { existsSync, readdirSync } from 'node:fs';

// Keep exclusions file-specific. New integration tests need an explicit decision.
export const optIns = [
  {
    files: ['kernel-execution', 'kernel-switching'].map(name =>
      'plugins/notebook/tests/integration/' + name + '.test.ts'),
    reason: 'Mock kernel integration tests run with npm run test:integration outside tests/unit.',
    review: '2027-03-31',
  },
  {
    // During migration, Chromium replaces these files outside the unit matrix.
    files: ['webr', 'pyodide'].map(name =>
      'plugins/notebook/tests/integration/strategus-spec-baseline-' + name + '.test.ts').filter(file => existsSync(file)),
    reason: 'Real kernel comparisons require RUN_KERNEL_INTEGRATION and runtime downloads.',
    review: '2027-03-31',
  },
  {
    files: ['plugins/notebook-plugin/tests/kernels/rD2EBootstrap.spec.ts'],
    reason: 'The bootstrap suite starts a real WebR session.',
    review: '2027-03-31',
  },
].filter(entry => entry.files.length);

export function exclusions(entries, today = new Date().toISOString().slice(0, 10)) {
  const paths = new Set();
  for (const { files, reason, review } of entries) {
    const date = new Date(review);
    if (!reason?.trim() || !Number.isFinite(date.valueOf()) ||
        date.toISOString().slice(0, 10) !== review || review < today) {
      throw new Error('Opt-in requires a reason and current review date for ' + files.join(', '));
    }
    for (const file of files) paths.add(file);
  }
  return paths;
}

export const testFile = /\.(spec|test)\.[cm]?[jt]sx?$/;

function* suites(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = dir + '/' + entry.name;
    if (entry.isDirectory()) {
      if (!['node_modules', 'coverage', 'dist', '.git'].includes(entry.name)
          && !file.endsWith('/tests/e2e')) yield* suites(file);
    } else if (testFile.test(file)) yield file;
  }
}

function count(node, key) {
  const value = node.getAttribute(key);
  if (!/^\d+$/.test(value)) throw new Error('Malformed JUnit ' + key);
  return Number(value);
}

export function validateRun(xml, pkg, excluded) {
  const root = new DOMParser({ onError() { throw new Error('Malformed JUnit XML'); } })
    .parseFromString(xml, 'application/xml').documentElement;
  if (root.tagName !== 'testsuites') throw new Error('Missing JUnit testsuites');
  const tests = count(root, 'tests');
  if (!tests) throw new Error('Zero discovered tests');
  const seconds = Number(root.getAttribute('time') || NaN);
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Invalid JUnit duration');
  if (count(root, 'failures') || count(root, 'errors') ||
      root.getElementsByTagName('error').length || root.getElementsByTagName('failure').length) {
    throw new Error('Failed JUnit tests');
  }
  if (root.getElementsByTagName('skipped').length || Number(root.getAttribute('skipped'))) {
    throw new Error('Unexpected skipped tests');
  }
  const expected = new Set([...suites(pkg)].filter(file => !excluded.has(file)));
  let actual = 0;
  for (const suite of root.getElementsByTagName('testsuite')) {
    const name = pkg + '/' + suite.getAttribute('name');
    if (!expected.delete(name)) throw new Error('Unexpected or duplicate suite ' + name);
    if (count(suite, 'skipped')) throw new Error('Unexpected skipped tests in ' + name);
    const cases = suite.getElementsByTagName('testcase').length;
    if (!cases || cases !== count(suite, 'tests') || count(suite, 'errors') || count(suite, 'failures')) {
      throw new Error('Incomplete or failed JUnit suite ' + name);
    }
    actual += cases;
  }
  if (expected.size) throw new Error('Missing suite ' + [...expected].join(', '));
  if (actual !== tests) throw new Error('JUnit test count mismatch');
  return { tests, seconds };
}
