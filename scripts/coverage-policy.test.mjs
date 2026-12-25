import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addedLines, countChanged, violations } from './coverage-policy.mjs';

test('a single metric below the floor fails even when the others are perfect', () => {
  const totals = Object.fromEntries(['lines', 'statements', 'branches', 'functions']
    .map(key => [key, { covered: 100, total: 100 }]));
  totals.lines.covered = 99;
  assert.deepEqual(violations('central/api', totals), []);
  totals.lines.covered--;
  assert.deepEqual(violations('central/api', totals), ['central/api lines (98/100) below 99%']);
  totals.lines = { covered: 0, total: 0 };
  assert.equal(violations('central/api', totals).length, 1);
});

test('counts executable changes once per package and includes untaken branches', () => {
  const diff = addedLines(`+++ b/central/api/src/index.ts
@@ -1 +1 @@
@@ -5,2 +5,0 @@
@@ -8 +6,3 @@
+new
+++ b/not-a-header
+new`);
  const counts = { lines: { total: 0, covered: 0 }, branches: { total: 0, covered: 0 } };
  const report = 'SF:src/index.ts\nDA:1,2\nDA:5,0\nDA:7,0\nBRDA:7,0,0,-\nBRDA:7,0,1,3\nSF:src/other.ts\nDA:1,0';
  for (const pkg of ['central/api', 'central/web']) countChanged(pkg, report, diff, counts);
  assert.deepEqual(counts, { lines: { total: 2, covered: 1 }, branches: { total: 2, covered: 1 } });
});
