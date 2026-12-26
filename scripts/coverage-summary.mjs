// Run from the checkout root, optionally passing the downloaded artifact directory.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { floors } from './coverage-policy.mjs';
import { exclusions, optIns, validateRun } from './coverage-tools/suites.mjs';

const root = process.argv[2] ?? '.';
const metrics = ['lines', 'statements', 'branches', 'functions'];
const totals = Object.fromEntries(metrics.map(key => [key, { covered: 0, total: 0 }]));
const packages = ['central', 'plugins'].flatMap(dir =>
  readdirSync(dir).map(name => dir + '/' + name)
).filter(pkg => {
  if (existsSync(join(pkg, 'package-lock.json'))) return true;
  const manifest = join(pkg, 'package.json');
  if (!existsSync(manifest)) return false;
  const { trex, scripts, dependencies, devDependencies } = JSON.parse(readFileSync(manifest, 'utf8'));
  // Trex function-only packages run Deno without an npm lockfile.
  if (trex?.functions) return false;
  // A skills pack publishes Markdown through Trex. Adding code must require floors.
  if (Array.isArray(trex?.skills) && trex.skills.length && !scripts && !dependencies && !devDependencies) {
    return readdirSync(pkg, { recursive: true, withFileTypes: true }).some(entry =>
      !entry.isDirectory() && !entry.name.endsWith('.md') && join(entry.parentPath, entry.name) !== manifest);
  }
  return true;
});
const excluded = exclusions(optIns);
const missing = Object.keys(floors).filter(pkg => !existsSync(join(pkg, 'package-lock.json')))
  .map(pkg => pkg + ' (missing package-lock.json)');
const missed = [];
const runs = [];

// All four outputs come from the same Vitest invocation. Refuse to publish
// a repository score if an upload was truncated or the tests failed.
function readRun(dir, pkg) {
  const entries = ['coverage-summary.json', 'lcov.info', 'index.html', 'junit.xml'];
  const absent = entries.filter(name => !statSync(join(dir, name), { throwIfNoEntry: false })?.size);
  if (absent.length) throw new Error(absent.join(', '));
  const read = file => readFileSync(join(dir, file), 'utf8');
  const run = validateRun(read('junit.xml'), pkg, excluded);
  const { total, ...files } = JSON.parse(read('coverage-summary.json'));
  const sources = new Map();
  for (const [file, counts] of Object.entries(files)) {
    const relative = file.slice(file.lastIndexOf('/' + pkg + '/src/') + 1);
    if (!relative.startsWith(pkg + '/src/') || sources.has(relative)) {
      throw new Error('Unexpected source ' + file);
    }
    sources.set(relative, counts);
    missed.push([relative, counts.branches.total - counts.branches.covered]);
  }
  for (const key of metrics) {
    let covered = 0;
    let size = 0;
    for (const counts of sources.values()) {
      const metric = counts[key];
      if (!Number.isSafeInteger(metric?.covered) || !Number.isSafeInteger(metric.total) ||
          metric.covered < 0 || metric.covered > metric.total) {
        throw new Error('Invalid ' + key + ' counts');
      }
      covered += metric.covered;
      size += metric.total;
    }
    if (!size || total?.[key]?.covered !== covered || total[key].total !== size) {
      throw new Error('Inconsistent ' + key + ' total');
    }
  }
  // The diff gate consumes LCOV, so a truncated upload must not look like unchanged code.
  const lcov = read('lcov.info').trim();
  if (!lcov.endsWith('end_of_record')) throw new Error('Truncated LCOV');
  for (const record of lcov.split('end_of_record')) {
    if (!record.trim()) continue;
    const file = pkg + '/' + record.match(/^SF:(.+)$/m)?.[1];
    const counts = sources.get(file);
    if (!sources.delete(file)) throw new Error('Unexpected LCOV source ' + file);
    for (const [key, pattern] of [
      ['lines', /^DA:\d+,(\d+)$/gm],
      ['branches', /^BRDA:\d+,\d+,\d+,(\d+|-)$/gm],
    ]) {
      const records = [...record.matchAll(pattern)];
      const hits = records.filter(match => Number(match[1]) > 0).length;
      if (records.length !== counts[key].total || hits !== counts[key].covered) {
        throw new Error('Inconsistent LCOV ' + key + ' in ' + file);
      }
    }
  }
  if (sources.size) throw new Error('Missing LCOV sources');
  return { ...run, total };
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
  try {
    if (!Object.hasOwn(floors, pkg)) throw new Error('Unrecognized package without coverage floors');
    const { total, ...run } = readRun(join(root, pkg, 'coverage'), pkg);
    runs.push({ pkg, ...run });
    row(pkg, total);
    for (const key of metrics) {
      totals[key].covered += total[key].covered;
      totals[key].total += total[key].total;
    }
  } catch (error) {
    missing.push(pkg + ' (' + error.message + ')');
  }
}

if (missing.length || !packages.length) {
  console.log('\nIncomplete coverage. Missing or invalid reports for ' + missing.join(', '));
  process.exitCode = 1;
} else {
  row('**All Node packages**', totals);
  console.log('\n### Vitest run details\n');
  console.log('| Package | Tests | Skipped | Test time (s) |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const { pkg, tests, seconds } of runs) {
    console.log(`| ${pkg} | ${tests} | 0 | ${seconds.toFixed(2)} |`);
  }
  console.log('\n### Opt-in suites outside unit coverage\n');
  for (const { files, reason, review } of optIns) {
    for (const file of files) console.log('- ' + file + ' — ' + reason + ' Review by ' + review + '.');
  }
  console.log('\n### Most missed branches\n');
  for (const [file, count] of missed.sort((a, b) => b[1] - a[1]).slice(0, 10)) {
    console.log('- ' + file + ' (' + count + ')');
  }
}
