// Read-only retrospective. Run from a clone with gh authenticated for Actions read access.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { affected, jobs, packages } from './harness.mjs';

const exec = promisify(execFile);
async function github(path) {
  const { stdout } = await exec('gh', ['api', 'repos/{owner}/{repo}/' + path], { maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(stdout);
}

function seconds(start, end) {
  if (!start || !end) throw new Error('Missing timing in Actions response');
  return (Date.parse(end) - Date.parse(start)) / 1000;
}

export function measure(runs, records, selection) {
  if (!runs.length || !records.length || runs.some(run => run.status !== 'completed')) {
    throw new Error('Expected completed workflows and job history');
  }
  const first = runs.map(run => run.created_at).sort()[0];
  const last = runs.map(run => run.updated_at).sort().at(-1);
  const quality = jobs(selection);
  let runtime = 0, proposedSavings = 0;
  const failures = [], missed = [], delays = [];
  for (const job of records) {
    if (job.conclusion === 'skipped') continue;
    const elapsed = seconds(job.started_at, job.completed_at);
    runtime += elapsed;
    if (job.created_at) delays.push(seconds(job.created_at, job.started_at));
    const omit = jobs(packages).includes(job.name) && !quality.includes(job.name);
    if (omit) proposedSavings += elapsed;
    if (job.conclusion !== 'success') {
      if (job.run_attempt === 1) failures.push(job.name);
      if (omit) missed.push(job.name);
    }
  }
  return { elapsed: seconds(first, last), runtime, proposedSavings, failures, missed, delays };
}

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(values.length * p);
  if (p === 0.5 && values.length % 2 === 0) return (sorted[rank - 1] + sorted[rank]) / 2;
  return sorted[rank - 1];
}

async function inspect(number, pull) {
  const files = await github('pulls/' + number + '/files?per_page=100');
  if (files.length !== pull.changed_files) throw new Error('Incomplete diff for #' + number);
  const paths = files.flatMap(file => [file.filename, file.previous_filename].filter(Boolean));
  const response = await github('actions/runs?event=pull_request&head_sha=' + pull.head.sha + '&per_page=100');
  if (response.total_count !== response.workflow_runs.length) throw new Error('Incomplete run list');
  const runs = response.workflow_runs.filter(run => run.head_branch === pull.head.ref);
  const records = [];
  for (const run of runs) {
    const history = await github('actions/runs/' + run.id + '/jobs?filter=all&per_page=100');
    if (history.total_count !== history.jobs.length) throw new Error('Incomplete job history for ' + run.id);
    records.push(...history.jobs);
  }
  return { number, ...measure(runs, records, affected(paths)) };
}

async function main(numbers) {
  if (!numbers.length || numbers.some(n => !/^\d+$/.test(n)) || new Set(numbers).size !== numbers.length) {
    throw new Error('Pass distinct PR numbers, for example node scripts/harness-metrics.mjs 49 50');
  }
  const rows = [];
  for (let i = 0; i < numbers.length; i += 3) {
    const batch = await Promise.all(numbers.slice(i, i + 3).map(async n => inspect(n, await github('pulls/' + n))));
    rows.push(...batch);
  }
  const time = rows.map(row => row.elapsed);
  const sum = key => rows.reduce((total, row) => total + row[key], 0);
  console.log(JSON.stringify({
    medianSeconds: percentile(time, 0.5), p95Seconds: percentile(time, 0.95),
    jobStartP95Seconds: percentile(rows.flatMap(row => row.delays), 0.95),
    runnerMinutes: sum('runtime') / 60, hypotheticalMinutesSaved: sum('proposedSavings') / 60,
    rows: rows.map(({ delays, ...row }) => row),
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
