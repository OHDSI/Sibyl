// Run from the checkout root, optionally passing the downloaded artifact directory.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const metrics = ['lines', 'statements', 'branches', 'functions'];
const totals = Object.fromEntries(metrics.map(key => [key, { covered: 0, total: 0 }]));
const packages = ['central', 'plugins'].flatMap(dir =>
  readdirSync(dir).map(name => dir + '/' + name)
).filter(pkg => existsSync(join(pkg, 'package-lock.json')));
const missing = [];
const missed = [];
const runs = [];

// All four outputs come from the same Vitest invocation. Refuse to publish
// a repository score if an upload was truncated or the tests failed.
function readRun(dir) {
  const entries = ['coverage-summary.json', 'lcov.info', 'index.html', 'junit.xml'];
  const absent = entries.filter(name => !statSync(join(dir, name), { throwIfNoEntry: false })?.size);
  if (absent.length) return { problem: absent.join(', ') };
  if (!/^DA:\d+,\d+/m.test(readFileSync(join(dir, 'lcov.info'), 'utf8'))) return { problem: 'empty LCOV' };
  const junit = readFileSync(join(dir, 'junit.xml'), 'utf8');
  const header = junit.match(/<testsuites\s[^>]*>/)?.[0] ?? '';
  const tests = Number(header.match(/ tests="(\d+)"/)?.[1]);
  const seconds = Number(header.match(/ time="([^"]+)"/)?.[1]);
  if (!tests || !Number.isFinite(seconds) || !header.includes(' failures="0"') ||
      !header.includes(' errors="0"') || !junit.trimEnd().endsWith('</testsuites>')) {
    return { problem: 'failed or incomplete JUnit' };
  }
  const skipped = [...junit.matchAll(/<testsuite\b[^>]* skipped="(\d+)"/g)]
    .reduce((sum, match) => sum + Number(match[1]), 0);
  return { tests, skipped, seconds };
}

function row(label, counts) {
  const cells = metrics.map(key => {
    const { covered, total } = counts[key];
    return total ? (100 * covered / total).toFixed(2) + '%' : '—';
  });
  console.log('|', [label, ...cells].join(' | '), '|');
}

console.log('## Unit test coverage\n');
console.log('| Package | Lines | Statements | Branches | Functions |');
console.log('| --- | ---: | ---: | ---: | ---: |');
for (const pkg of packages) {
  const dir = join(root, pkg, 'coverage');
  const run = readRun(dir);
  if (run.problem) {
    missing.push(pkg + ' (' + run.problem + ')');
    continue;
  }
  runs.push({ pkg, ...run });
  const { total, ...files } = JSON.parse(readFileSync(join(dir, 'coverage-summary.json'), 'utf8'));
  if (!total.lines.total) throw new Error('Empty report for ' + pkg);
  row(pkg, total);
  for (const key of metrics) {
    totals[key].covered += total[key].covered;
    totals[key].total += total[key].total;
  }
  for (const [file, counts] of Object.entries(files)) {
    // Only count sources owned by this package, even for local file: dependencies.
    const relative = file.slice(file.lastIndexOf('/' + pkg + '/src/') + 1);
    if (!relative.startsWith(pkg + '/src/')) throw new Error('Unexpected source ' + file);
    missed.push([relative, counts.branches.total - counts.branches.covered]);
  }
}

if (missing.length || !packages.length) {
  console.log('\nIncomplete coverage. Missing reports for ' + missing.join(', '));
  process.exitCode = 1;
} else {
  row('**All Node packages**', totals);
  console.log('\n### Vitest run details\n');
  console.log('| Package | Tests | Skipped | Test time (s) |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const { pkg, tests, skipped, seconds } of runs) {
    console.log(`| ${pkg} | ${tests} | ${skipped} | ${seconds.toFixed(2)} |`);
  }
  console.log('\n### Most missed branches\n');
  for (const [file, count] of missed.sort((a, b) => b[1] - a[1]).slice(0, 10)) {
    console.log('- ' + file + ' (' + count + ')');
  }
}
