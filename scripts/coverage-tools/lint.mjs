import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import parser from '@typescript-eslint/parser';
import vitest from '@vitest/eslint-plugin';
import { Linter } from 'eslint';
import { changedLines } from '../coverage-policy.mjs';
import { testFile } from './suites.mjs';

export function lintTests(source, filename) {
  return new Linter().verify(source, {
    files: ['**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}'],
    languageOptions: { parser },
    plugins: { vitest },
    rules: { 'vitest/no-conditional-expect': 'error' },
  }, { filename, allowInlineConfig: false });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2];
  if (!base) throw new Error('Pass the PR base commit');
  for (const [file, added] of changedLines(base)) {
    if (!testFile.test(file) || file.includes('/tests/e2e/') || !added.size) continue;
    for (const issue of lintTests(readFileSync(file, 'utf8'), file)) {
      if (!issue.fatal && !added.has(issue.line)) continue;
      console.error(file + ':' + issue.line + ':' + issue.column + ' ' + issue.message);
      process.exitCode = 1;
    }
  }
}
