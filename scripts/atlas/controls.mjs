import { parse, NodeTypes } from '@vue/compiler-dom'

// Atlas has no equivalent for these host containers or the browser file picker.
// A new exception needs a specific source file and a rationale here.
const exceptions = {
  'central/web/src/App.vue': ['v-app', 'v-app-bar', 'v-app-bar-title', 'v-main'],
  'central/web/src/components/NewStudyDialog.vue': ['v-file-input'],
  // Atlas buttons launch hidden native pickers for portable study and result ZIPs.
  'plugins/network/src/views/ExecutionView.vue': ['input:file'],
  'plugins/studies/src/views/LocalTab.vue': ['input:file'],
  'plugins/network/src/views/SubmitResultsView.vue': ['v-file-input'],
  'plugins/notebook-plugin/src/NotebookApp.vue': ['v-app', 'v-main'],
  'plugins/notebook-plugin/src/views/NotebookEditorView.vue': ['input:file'],
  'plugins/notebook/example/src/App.vue': ['input:file'],
  'plugins/results-viewer/src/components/DataLoader.vue': ['input:file'],
  'plugins/results-viewer/src/components/ResultsLibrary.vue': ['input:file'],
  'plugins/sibyl/src/App.vue': ['v-app', 'v-main'],
  // Form validation and enter-to-submit behavior are provided by Vuetify.
  'plugins/sibyl/src/views/LoginView.vue': ['v-form'],
  'plugins/sibyl/src/components/settings/EnvironmentsSection.vue': ['v-form'],
  // Atlas tabs provide the tab strip, but not the drawer or its panel switcher.
  'plugins/sibyl/src/components/SettingsPanel.vue': ['v-navigation-drawer', 'v-tabs-window', 'v-tabs-window-item'],
  'plugins/strategus/src/components/AdvancedSection.vue': ['v-expand-transition'],
  'plugins/strategus/src/views/OverviewPanel.vue': ['input:file'],
  'plugins/studies/src/views/ResultsTab.vue': ['input:file'],
}

const native = new Set(['button', 'input', 'input:file', 'select', 'textarea', 'dialog', 'table', 'progress'])
const kebab = tag => tag.replace(/[A-Z]/g, (letter, index) => (index ? '-' : '') + letter.toLowerCase())

export function inspect(file, source) {
  const report = { atlas: 0, exceptions: [], violations: [], colors: 0 }
  const countColors = css => {
    report.colors += css.replace(/\/\*[\s\S]*?\*\//g, '').match(/#[a-f\d]{3,8}\b|rgba?\(\s*\d|hsla?\(\s*\d/gi)?.length ?? 0
  }
  function visit(node) {
    if (node.type !== NodeTypes.ELEMENT) return
    const attr = name => node.props.find(p => p.type === NodeTypes.ATTRIBUTE && p.name === name)?.value?.content
    let tag = kebab(node.tag === 'component' ? attr('is') ?? node.tag : node.tag)
    if (tag === 'input' && attr('type') === 'file') tag = 'input:file'
    if (tag.startsWith('atlas-')) report.atlas++
    if (tag.startsWith('v-') || native.has(tag)) {
      if (exceptions[file]?.includes(tag)) report.exceptions.push(tag)
      else report.violations.push(file + ':' + node.loc.start.line + ' replace ' + tag + ' with its Atlas equivalent')
    }
    countColors(attr('style') ?? '')
    node.children.forEach(visit)
  }
  for (const block of parse(source, { parseMode: 'sfc' }).children) {
    if (block.tag === 'template') block.children.forEach(visit)
    if (block.tag === 'style') countColors(block.loc.source)
  }
  return report
}

export function dependencies(pkg, manifest, lock, expected) {
  const issues = []
  const deps = { ...manifest.devDependencies, ...manifest.dependencies }
  if (![expected, '^' + expected].includes(deps['@ohdsi/atlas-ui']) || lock.packages?.['node_modules/@ohdsi/atlas-ui']?.version !== expected) {
    issues.push(pkg + ' must use the shared @ohdsi/atlas-ui version ' + expected)
  }
  for (const dep of Object.keys(deps)) {
    if (/^(reka-ui|radix-vue|element-plus|primevue|naive-ui|ant-design-vue|quasar|@headlessui\/vue|@radix-ui\/.*|@mui\/.*)$/.test(dep)) {
      issues.push(pkg + ' introduces a competing control library ' + dep)
    }
  }
  return issues
}
