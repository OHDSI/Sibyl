// Run from the repository root. No tools beyond Node and installed package scripts.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, statSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const packages = ['central', 'plugins'].flatMap(root =>
  readdirSync(root).map(name => root + '/' + name)
).filter(pkg => existsSync(pkg + '/package-lock.json'));

// Local dependencies must be installed first, including file:../notebook.
const prerequisites = {
  'central/api': ['central/shared'],
  'central/web': ['central/shared'],
  'plugins/notebook-plugin': ['plugins/notebook'],
};

// Additional consumer journeys exercise the contracts between these packages.
const consumers = {
  'central/shared': ['plugins/network'],
  'central/api': ['plugins/network', 'central/web'],
  'plugins/strategus': ['plugins/studies', 'plugins/network', 'plugins/notebook'],
  'plugins/studies': ['plugins/sibyl'],
  'plugins/notebook-plugin': ['plugins/sibyl'],
  'plugins/network': ['plugins/sibyl'],
};

export function affected(files) {
  const selected = new Set();
  for (const file of files) {
    const pkg = packages.find(p => file.startsWith(p + '/'));
    if (!pkg || /\/(?:[^/]*config\.[^/]+|package(?:-lock)?\.json)$/.test(file)) return packages;
    selected.add(pkg);
    // The reviewed submission fixture also drives the Strategus round trip.
    if (file.startsWith('central/shared/tests/fixtures/') || file === 'central/shared/') {
      selected.add('plugins/strategus');
    }
  }
  for (const pkg of selected) {
    for (const [consumer, deps] of Object.entries(prerequisites)) {
      if (deps.includes(pkg)) selected.add(consumer);
    }
    for (const consumer of consumers[pkg] ?? []) selected.add(consumer);
  }
  return packages.filter(pkg => selected.has(pkg));
}

export function jobs(selection) {
  const selected = new Set(selection);
  return [
    ...['central/web', 'plugins/network', 'plugins/notebook', 'plugins/sibyl']
      .filter(pkg => selected.has(pkg)).map(pkg => 'browser (' + pkg + ')'),
    ...(selected.has('plugins/notebook') ? ['builders', 'worker-parity', 'notebook-mutation'] : []),
    ...(selected.has('plugins/strategus') ? ['mutation'] : []),
  ];
}

function report(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n');
}

export function classify(phase, result, junit = '') {
  if (result.error?.code === 'ETIMEDOUT') return 'timeout';
  if (phase === 'install') return result.status === 0 ? 'passed' : 'setup failure';
  if (result.status === 0) return junit ? 'passed' : 'missing JUnit';
  if (/<failure\b/.test(junit)) return /timed out|TimeoutError/i.test(junit) ? 'test timeout' : 'test failure';
  return 'runner failure';
}

function run(pkg, phase) {
  const started = Date.now();
  const install = phase === 'install';
  const junit = pkg + '/coverage/junit.xml';
  const command = 'node scripts/harness.mjs ' + phase + ' ' + pkg;
  const result = spawnSync('npm', install ? ['ci'] : ['run', 'test:coverage'], {
    cwd: pkg, stdio: 'inherit', timeout: 15 * 60_000,
  });
  // Never copy test output, URLs, npm configuration or secrets into the summary.
  const current = !install && existsSync(junit) && statSync(junit).mtimeMs >= started - 1;
  const status = classify(phase, result, current ? readFileSync(junit, 'utf8') : '');
  report('- `' + command + '` — **' + status + '** (' + ((Date.now() - started) / 1000).toFixed(1) + ' s)');
  if (status !== 'passed') {
    if (result.error) console.error(result.error.code);
    throw new Error(status + ' for ' + pkg + '. Reproduce with ' + command);
  }
}

function main([mode, target, ...extra]) {
  if (mode === 'list') return console.log(packages.join('\n'));
  if (mode === 'plan' && target && !target.startsWith('-')) {
    const files = execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', target, 'HEAD'])
      .toString().split('\0').filter(Boolean);
    const selection = affected(files);
    report('### Proposed selection (report only, all jobs still run)');
    report('Packages — ' + selection.join(', '));
    report('Quality jobs — ' + (jobs(selection).join(', ') || 'none'));
    return;
  }
  if (!['install', 'run', 'affected'].includes(mode) || extra.length ||
      !(packages.includes(target) || (target === 'all' && mode !== 'affected'))) {
    throw new Error('Usage: node scripts/harness.mjs list | plan BASE | install PACKAGE|all | run PACKAGE|all | affected PACKAGE');
  }
  const selection = mode === 'affected' ? affected([target + '/']) : target === 'all' ? packages : [target];
  const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  const npm = execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim();
  report('### ' + mode + ' ' + target + ' · ' + sha + ' · Node ' + process.version +
    ' · npm ' + npm + ' · attempt ' + (process.env.GITHUB_RUN_ATTEMPT || 1));
  const steps = mode === 'install' ? new Set(selection.flatMap(pkg => [...(prerequisites[pkg] ?? []), pkg])) : selection;
  for (const pkg of steps) run(pkg, mode === 'install' ? 'install' : 'run');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
