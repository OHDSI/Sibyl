import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Percentages in the same order as coverage-summary.mjs, rounded down.
const metrics = ['lines', 'statements', 'branches', 'functions'];
export const floors = {
  'central/api': [99, 99, 92, 98],
  'central/shared': [95, 95, 50, 25],
  'central/web': [91, 91, 91, 70],
  'plugins/execution-api': [95, 95, 85, 95],
  'plugins/network': [93, 93, 78, 86],
  'plugins/notebook': [96, 95, 91, 94],
  'plugins/notebook-plugin': [97, 97, 89, 84],
  'plugins/results-viewer': [10, 10, 82, 56],
  'plugins/sibyl': [85, 85, 83, 81],
  'plugins/strategus': [97, 97, 92, 84],
  'plugins/studies': [91, 91, 81, 80],
};

export function violations(pkg, totals) {
  return metrics.flatMap((metric, i) => {
    const { total, covered } = totals[metric];
    const minimum = floors[pkg][i];
    return total > 0 && covered <= total && covered * 100 >= minimum * total
      ? [] : [pkg + ' ' + metric + ' (' + covered + '/' + total + ') below ' + minimum + '%'];
  });
}

// Parse only the new side of zero-context hunks. A deletion has zero new lines.
export function addedLines(diff) {
  const changed = new Map();
  let file;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) file = undefined;
    if (!file && line.startsWith('+++ b/')) {
      file = line.slice(6).trimEnd();
      changed.set(file, new Set());
    }
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!file || !match) continue;
    for (let i = 0; i < Number(match[2] ?? 1); i++) changed.get(file).add(Number(match[1]) + i);
  }
  return changed;
}

export function countChanged(pkg, lcov, changed, counts) {
  let lines;
  for (const line of lcov.split('\n')) {
    if (line.startsWith('SF:')) lines = changed.get(pkg + '/' + line.slice(3));
    if (!lines) continue;
    const branch = line.startsWith('BRDA:');
    if (!branch && !line.startsWith('DA:')) continue;
    const fields = line.slice(line.indexOf(':') + 1).split(',');
    if (!lines.has(Number(fields[0]))) continue;
    const metric = branch ? counts.branches : counts.lines;
    metric.total++;
    if (Number(fields[branch ? 3 : 1]) > 0) metric.covered++;
  }
}

export function changedLines(base) {
  // Actions checks out the synthetic merge commit. Compare it with its base.
  return addedLines(execFileSync('git',
    ['-c', 'core.quotePath=false', 'diff', '--no-renames', '--unified=0', base, 'HEAD', '--', 'central', 'plugins'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
}

function main(root = '.', base) {
  const failures = [];
  const counts = { lines: { total: 0, covered: 0 }, branches: { total: 0, covered: 0 } };
  const changed = base && changedLines(base);
  for (const pkg of Object.keys(floors)) {
    const dir = join(root, pkg, 'coverage');
    const { total } = JSON.parse(readFileSync(join(dir, 'coverage-summary.json'), 'utf8'));
    failures.push(...violations(pkg, total));
    const lcov = readFileSync(join(dir, 'lcov.info'), 'utf8');
    if (!lcov.includes('DA:')) throw new Error('Missing LCOV data for ' + pkg);
    if (changed) countChanged(pkg, lcov, changed, counts);
  }
  console.log('\n### Package coverage floors\n');
  if (failures.length) {
    for (const failure of failures) console.log('- ' + failure);
    process.exitCode = 1;
  } else console.log('All package floors met.');

  if (!changed) return;
  console.log('\n### Changed executable code\n');
  console.log(process.env.ENFORCE_CHANGED_COVERAGE === 'true' ? 'Enforced' : 'Advisory');
  for (const [metric, target] of Object.entries({ lines: 85, branches: 75 })) {
    const { covered, total } = counts[metric];
    const actual = total ? (100 * covered / total).toFixed(2) + '%' : 'No measurable changes';
    console.log('- ' + metric + ' ' + actual + ' (' + covered + '/' + total + '), target ' + target + '%');
    if (covered * 100 < target * total) {
      if (process.env.ENFORCE_CHANGED_COVERAGE === 'true') process.exitCode = 1;
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(...process.argv.slice(2));
