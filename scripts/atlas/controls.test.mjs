import assert from 'node:assert/strict'
import test from 'node:test'
import { dependencies, inspect } from './controls.mjs'

test('parses nested templates, ignores comments and scripts, and reports both Vue naming conventions', () => {
  const report = inspect('App.vue', `<template>
    <!-- <input> -->
    <AtlasDialog><template #actions>
      <VBtn/><v-text-field/><atlas-button/><button/><component is="VSelect"/>
    </template></AtlasDialog>
    <div style="color: #abc" />
  </template>
  <script setup>const sample = '<v-text-field>'</script>
  <style scoped>.item { color: rgb(1,2,3) }</style>`)
  assert.equal(report.atlas, 2)
  assert.equal(report.colors, 2)
  assert.equal(report.violations.length, 4)
  assert.match(report.violations[0], /App.vue:4 replace v-btn/)
  assert.match(report.violations[3], /v-select/)
})

test('a file input exception cannot authorize a plain input or a different file', () => {
  const source = '<template><input type="file"><input><input :type="kind"></template>'
  const report = inspect('plugins/studies/src/views/ResultsTab.vue', source)
  assert.deepEqual(report.exceptions, ['input:file'])
  assert.equal(report.violations.length, 2)
  assert.equal(inspect('Other.vue', source).violations.length, 3)
})

test('checks both dependency declarations and installed versions', () => {
  const manifest = { dependencies: { '@ohdsi/atlas-ui': '^1.2.3' } }
  const lock = { packages: { 'node_modules/@ohdsi/atlas-ui': { version: '1.2.3' } } }
  assert.deepEqual(dependencies('demo', manifest, lock, '1.2.3'), [])
  assert.equal(dependencies('demo', manifest, {}, '1.2.3').length, 1)
  assert.equal(dependencies('demo', {}, lock, '1.2.3').length, 1)
  manifest.dependencies['reka-ui'] = '1.0.0'
  assert.match(dependencies('demo', manifest, lock, '1.2.3')[0], /reka-ui/)
})
