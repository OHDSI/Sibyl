import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const plugins = ['studies', 'strategus', 'network', 'notebook-plugin', 'results-viewer'];
const names = [...plugins.map(p => p.replace('-plugin', '')), 'execution-api', 'hades-flow', 'cohort-discovery-flow'];
const registry = 'https://registry.npmjs.org';
const read = path => JSON.parse(readFileSync(path));
const manifest = (dir, data) => writeFileSync(join(dir, 'package.json'), JSON.stringify(data, null, 2) + '\n');
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' });

export function release(tag, scope) {
  if (!/^@[a-z0-9][a-z0-9-]*$/.test(scope)) throw Error('Invalid npm scope');
  const number = '(0|[1-9][0-9]*)';
  const stable = [number, number, number].join('\\.');
  if (!new RegExp('^v' + stable + '(-(alpha|beta|rc)\\.' + number + ')?$').test(tag))
    throw Error('Expected vX.Y.Z with optional -alpha.N, -beta.N or -rc.N');
  return { version: tag.slice(1), scope, channel: tag.includes('-') ? 'next' : 'latest' };
}

export function pack({ scope, version }, assets, output, baseline) {
  mkdirSync(output, { recursive: true });
  const stage = mkdtempSync(join(tmpdir(), 'sibyl-'));
  try {
    for (const dir of [...plugins, 'execution-api']) {
      const src = 'plugins/' + dir;
      const pkg = read(src + '/package.json');
      const name = dir.replace('-plugin', '');
      const dest = join(stage, name);
      mkdirSync(dest);
      const data = {
        name: scope + '/' + name, version, license: 'Apache-2.0',
        repository: { type: 'git', url: 'git+https://github.com/OHDSI/Sibyl.git', directory: src },
        description: pkg.description || 'Sibyl execution service for TREX',
      };
      cpSync('LICENSE', join(dest, 'LICENSE'));
      if (dir === 'execution-api') {
        // TREX derives auth and routes from the deployed manifest's scope.
        const plugin = join(dest, 'plugin');
        cpSync(join(assets, dir), plugin, { recursive: true });
        cpSync(src + '/migrations', join(plugin, 'migrations'), { recursive: true });
        readFileSync(join(plugin, 'functions/index.ts'));
        manifest(plugin, { name: pkg.name, version, type: pkg.type, trex: pkg.trex });
        cpSync(src + '/README.md', join(dest, 'README.md'));
      } else {
        // Vite bundles everything except the host's Vue import.
        const id = pkg.name.split('/')[1];
        cpSync(join(assets, id), join(dest, 'dist'), { recursive: true });
        readFileSync(join(dest, 'dist/index.system.js'));
        Object.assign(data, { type: pkg.type, exports: pkg.exports, trex: pkg.trex,
          peerDependencies: { vue: pkg.dependencies.vue } });
        if (dir === 'results-viewer') run('node', src + '/scripts/verify-pkg-dist.js', dest);
      }
      manifest(dest, data);
      run('npm', 'pack', dest, '--ignore-scripts', '--loglevel=error', '--pack-destination', output);
    }
    run('python3', 'execution/build/package.py', '--d2e', baseline, '--output', output,
      '--version', version, '--scope', scope);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export function inspect({ scope, version }, output) {
  const expected = new Set(names.map(name => scope + '/' + name));
  const packages = readdirSync(output).filter(f => f.endsWith('.tgz')).map(file => {
    const path = resolve(output, file);
    const pkg = JSON.parse(execFileSync('tar', ['-xOf', path, 'package/package.json']));
    if (!expected.delete(pkg.name) || pkg.version !== version || pkg.private || pkg.publishConfig || pkg.scripts)
      throw Error('Unexpected manifest in ' + file);
    const integrity = 'sha512-' + createHash('sha512').update(readFileSync(path)).digest('base64');
    return { path, name: pkg.name, integrity };
  });
  if (expected.size) throw Error('Missing packages ' + [...expected].join(', '));
  return packages;
}

export async function pending(packages, version, lookup = fetch) {
  const todo = [];
  for (const pkg of packages) {
    const url = registry + '/' + pkg.name.replace('/', '%2f') + '/' + version;
    const response = await lookup(url, { signal: AbortSignal.timeout(30000) });
    if (response.status === 404) todo.push(pkg);
    else if (!response.ok || (await response.json()).dist.integrity !== pkg.integrity)
      throw Error('Cannot verify matching published bytes for ' + pkg.name);
  }
  return todo;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, output, assets, baseline] = process.argv.slice(2);
  const config = release(process.env.GITHUB_REF_NAME, process.env.NPM_SCOPE);
  if (command === 'config') {
    for (const [key, value] of Object.entries(config)) console.log(key + '=' + value);
  } else if (command === 'pack') {
    pack(config, assets, output, baseline);
    inspect(config, output);
  } else if (command === 'publish') {
    if (!process.env.NODE_AUTH_TOKEN) throw Error('Missing npm environment secret NPMJS');
    for (const pkg of await pending(inspect(config, output), config.version))
      run('npm', 'publish', pkg.path, '--access', 'public', '--ignore-scripts',
        '--registry', registry, '--tag', config.channel);
  } else throw Error('Expected config, pack or publish');
}
