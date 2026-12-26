import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect, pack, pending, release } from './npm.mjs';

test('only version tags can reach a release channel', () => {
  assert.equal(release('v2.3.4').channel, 'latest');
  for (const kind of ['alpha', 'beta', 'rc'])
    assert.equal(release('v0.1.2-' + kind + '.1').channel, 'next');
  for (const tag of ['v1', 'v01.0.0', 'v1.2.3-rc.01', 'v1.2.3+build', 'v1.2.3/other'])
    assert.throws(() => release(tag));
});

test('retries skip identical versions and reject conflicting or inaccessible ones', async () => {
  const packages = [{ name: 'sibyl-first', integrity: 'abc' }, { name: 'sibyl-second' }];
  const lookup = async url => url.includes('first')
    ? Response.json({ dist: { integrity: 'abc' } }) : new Response(null, { status: 404 });
  assert.deepEqual(await pending(packages, '1.0.0', lookup), packages.slice(1));
  for (const response of [Response.json({ dist: { integrity: 'def' } }), new Response(null, { status: 503 })])
    await assert.rejects(pending(packages, '1.0.0', async () => response));
});

test('assemble and inspect all eight packages against the pinned D2E source',
  { skip: !process.env.BASELINE }, t => {
    const root = mkdtempSync(join(tmpdir(), 'release-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const output = join(root, 'out');
    const config = release('v1.2.3-rc.1');
    for (const dir of ['studies-plugin', 'network-plugin', 'notebook-plugin', 'strategus-plugin',
      'results-viewer', 'results-viewer/shinylive', 'results-viewer/r-packages', 'execution-api/functions']) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, 'index.system.js'), 'System.register()');
    }
    for (const path of ['results-viewer/shinylive/shinylive-sw.js', 'results-viewer/shinylive/app.json',
      'results-viewer/r-packages/test.tar.gz', 'execution-api/functions/index.ts'])
      writeFileSync(join(root, path), 'fixture');
    pack(config, root, output, process.env.BASELINE);
    const packages = inspect(config, output);
    for (const { path } of packages) {
      execFileSync('npm', ['publish', path, '--dry-run', '--offline', '--ignore-scripts', '--access', 'public',
        '--registry', 'https://registry.npmjs.org', '--tag', 'next', '--loglevel=error']);
    }
    assert.deepEqual(packages.map(pkg => pkg.name).sort(), [
      'sibyl-cohort-discovery-flow', 'sibyl-execution-api', 'sibyl-hades-flow', 'sibyl-network',
      'sibyl-notebook', 'sibyl-results-viewer', 'sibyl-strategus', 'sibyl-studies',
    ]);
    for (const { name, path } of packages) {
      const extract = file => JSON.parse(execFileSync('tar', ['-xOf', path, 'package/' + file]));
      const pkg = extract('package.json');
      if (name.endsWith('-flow')) {
        for (const flow of pkg.trex.flow.flows)
          assert.equal(flow.command, '/app/run-flow.sh ' + name);
      } else if (name === 'sibyl-execution-api') {
        assert.equal(extract('plugin/package.json').name, '@ohdsi/execution-api');
      } else {
        assert.equal(pkg.dependencies, undefined);
        assert.equal(pkg.exports['.'], './dist/index.system.js');
      }
    }
    rmSync(packages[0].path);
    assert.throws(() => inspect(config, output), /Missing packages/);
  });
