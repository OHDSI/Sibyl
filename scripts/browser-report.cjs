// Playwright reporter for single-project, zero-retry Chromium jobs.
// Persist source locations and outcomes only. Errors, titles, URLs, stdout
// and request bodies can contain session data and stay out of JUnit.
const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { join, relative } = require('node:path');

function source(test) {
  const { file, line, column } = test.location;
  return relative(process.cwd(), file).replace(/[^a-zA-Z0-9_./-]/g, '_') + ':' + line + ':' + column;
}

module.exports = class BrowserReport {
  tests = [];

  onBegin(config, suite) {
    this.dir = config.projects[0].outputDir;
    this.tests = suite.allTests();
  }

  async onEnd(result) {
    if (!this.dir) return { status: 'failed' };
    const failures = [];
    const cases = this.tests.map((test, index) => {
      const first = test.results[0];
      const status = !first ? 'missing' : test.results.length > 1 ? 'retried' : first.status;
      const name = source(test);
      if (status !== 'passed') failures.push(name + ' (' + status + ')');
      const failure = status === 'passed' ? '' : '<failure message="' + status + '"/>';
      return '<testcase classname="' + name.split(':')[0] + '" name="' + name + ' #' + (index + 1) +
        '" time="' + (first?.duration ?? 0) / 1000 + '">' + failure + '</testcase>';
    });
    // A setup error or failed teardown can leave every reported test green.
    const runnerError = !cases.length || (result.status !== 'passed' && !failures.length);
    if (runnerError) cases.push('<testcase name="runner"><error message="No tests or runner failed"/></testcase>');
    const attributes = ' tests="' + cases.length + '" failures="' + failures.length +
      '" errors="' + Number(runnerError) + '" time="' + (result.duration / 1000).toFixed(3) + '"';
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, 'junit.xml'), [
      '<testsuites' + attributes + '>', '<testsuite name="Chromium"' + attributes + '>',
      ...cases, '</testsuite>', '</testsuites>', '',
    ].join('\n'));

    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) {
      const lines = ['### Chromium · ' + this.tests.length + ' discovered · ' +
        (this.tests.length - failures.length) + ' passed · ' + (result.duration / 1000).toFixed(1) + ' s'];
      if (runnerError) lines.push('No tests discovered or runner failed. Inspect the Playwright step.');
      for (const failure of failures.slice(0, 15)) lines.push('- ' + failure);
      appendFileSync(summary, lines.join('\n') + '\n');
    }
    if (runnerError || failures.length) {
      console.error('Incomplete Chromium run. Expected every discovered case to pass on its first attempt.');
      return { status: 'failed' };
    }
  }
};
