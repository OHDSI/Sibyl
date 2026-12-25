// Run the package's locked Vitest and preserve its own Vite config and test environment.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const result = spawnSync(process.execPath, [
  resolve('node_modules/vitest/vitest.mjs'), 'run', ...process.argv.slice(2),
  '--coverage.enabled',
  '--coverage.provider=v8',
  '--coverage.include=src/**/*.{ts,tsx,js,vue}',
  '--coverage.exclude=**/*.{spec,test,d}.ts',
  '--coverage.reportOnFailure',
  '--coverage.reporter=text-summary',
  '--coverage.reporter=json-summary',
  '--coverage.reporter=html',
  '--coverage.reporter=lcovonly',
  '--reporter=default',
  '--reporter=junit',
  '--outputFile.junit=coverage/junit.xml',
], { stdio: 'inherit' });

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
