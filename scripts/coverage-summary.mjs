// Run from the checkout root, optionally passing the downloaded artifact directory.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const metrics = ['lines', 'statements', 'branches', 'functions'];
const totals = Object.fromEntries(metrics.map(key => [key, { covered: 0, total: 0 }]));
const packages = ['central', 'plugins'].flatMap(dir =>
  readdirSync(dir).map(name => dir + '/' + name)
).filter(pkg => existsSync(join(pkg, 'package-lock.json')));
const missing = [];
const missed = [];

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
  const path = join(root, pkg, 'coverage/coverage-summary.json');
  if (!existsSync(path)) {
    missing.push(pkg);
    continue;
  }
  const { total, ...files } = JSON.parse(readFileSync(path, 'utf8'));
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
  console.log('\n### Most missed branches\n');
  for (const [file, count] of missed.sort((a, b) => b[1] - a[1]).slice(0, 10)) {
    console.log('- ' + file + ' (' + count + ')');
  }
}
