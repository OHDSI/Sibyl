# Vue Notebook

A reusable Vue 3 notebook component supporting Python, R, and Markdown cells with pluggable kernel backends.

## Features

- **Multi-language support**: Python (via Pyodide), R (via WebR), and Markdown cells
- **Pluggable kernels**: In-browser execution with Pyodide/WebR or remote Jupyter servers
- **Real-time output streaming**: See results as they're generated
- **Drag-and-drop cell reordering**: Intuitive cell management with Vue Draggable
- **Jupyter notebook compatibility**: Import/export .ipynb files
- **Undo/redo support**: Full history tracking for notebook operations
- **Keyboard shortcuts**: Jupyter-style shortcuts for efficient editing
- **Syntax highlighting**: CodeMirror 6 with Python and R support
- **Performance optimized**: Content-visibility virtualization for large notebooks

## Installation and hosting

Set up read access to the OHDSI GitHub Packages registry for `@ohdsi/atlas-ui`
and run `npm ci` in `plugins/notebook`. The standalone demo (`npm run dev`)
and example install the Atlas theme through `src/standalone.ts`.

The notebook component requires a Vuetify 3 provider. The Sibyl plugin already
installs one, preferring the shell's defaults. When embedding the source, resolve
`vue`, `vuetify` and `@ohdsi/atlas-ui` to one copy each. Keep the standalone
entry and Tailwind preflight out of the host bundle. The plugin loads only the
theme and utilities used for editor layout.

```ts
import { createApp } from 'vue'
import { createVuetify } from 'vuetify'
import { buildVuetifyOptions } from '@ohdsi/atlas-ui'
import { Notebook, PyodideKernel, createEmptyNotebook } from '@trex/notebook'

createApp(Notebook, {
  initialData: createEmptyNotebook(),
  kernels: [new PyodideKernel()],
  defaultKernelConfig: { type: 'pyodide' },
}).use(createVuetify(buildVuetifyOptions())).mount('#root')
```

Atlas provides the toolbar, menus, language and kernel choices, cell actions,
and output expansion. Inline Lucide icons work without a host font. CodeMirror
handles source editing and keyboard interaction. Markdown, rich cell output
and drag handles retain their notebook-specific rendering. The plugin uses a
hidden native file input to open local `.ipynb` files from its Atlas Import button.

## Development

```bash
# Start development server
npm run dev

# Run unit tests
npm test

# Run tests with coverage
npm run test:coverage

# Run E2E tests
npm run test:e2e

# Type check
npm run typecheck

# Lint
npm run lint

# Production build
npm run build
```

## Project Structure

```
src/
├── components/notebook/   # Vue components (Notebook, Cell, CodeCell, etc.)
├── hooks/                 # Vue composables (useNotebook, useKernel, useCellExecution)
├── kernels/               # Kernel implementations (Pyodide, WebR, Jupyter)
├── types/                 # TypeScript type definitions
└── utils/                 # Serialization utilities

example/                   # Demo application
tests/
├── unit/                  # Vitest unit tests
├── integration/           # Kernel integration tests
└── e2e/                   # Playwright E2E tests
```

## Kernel Configuration

### Pyodide (In-Browser Python)

```tsx
import { PyodideKernel } from '@trex/notebook'

const kernel = new PyodideKernel()

// Connect with optional preloaded packages
await kernel.connect({
  type: 'pyodide',
  preloadPackages: ['numpy', 'pandas'],
})
```

### WebR (In-Browser R)

```tsx
import { WebRKernel } from '@trex/notebook'

const kernel = new WebRKernel()

await kernel.connect({
  type: 'webr',
  preloadPackages: ['ggplot2'],
})
```

**Note**: WebR requires COOP/COEP headers for SharedArrayBuffer support:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

### Jupyter (Remote Server)

```tsx
import { JupyterKernel } from '@trex/notebook'

const kernel = new JupyterKernel()

await kernel.connect({
  type: 'jupyter',
  serverUrl: 'http://localhost:8888',
  kernelId: 'your-kernel-id',
  token: 'your-token',
})
```

## Import/Export

```tsx
import { toIpynb, fromIpynb, serializeIpynb, parseIpynb } from '@trex/notebook'

// Export to .ipynb format
const ipynb = toIpynb(notebookData)
const json = serializeIpynb(notebookData)

// Import from .ipynb
const data = fromIpynb(ipynbObject)
const data = parseIpynb(jsonString)
```

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `Shift+Enter` | Run cell |
| `Ctrl/Cmd+Z` | Undo |
| `Ctrl/Cmd+Shift+Z` | Redo |
| `Arrow Up/Down` | Navigate cells |
| `A` | Add cell above |
| `B` | Add cell below |
| `M` | Convert to markdown |
| `Y` | Convert to code |
| `Delete/Backspace` | Delete cell |
| `Escape` | Deselect cell |

## API Reference

### NotebookProps

| Prop | Type | Description |
|------|------|-------------|
| `initialData` | `NotebookData` | Initial notebook data |
| `data` | `NotebookData` | Controlled notebook data |
| `onChange` | `(data: NotebookData) => void` | Called when notebook changes |
| `kernels` | `KernelPlugin[]` | Available kernel instances |
| `defaultKernelConfig` | `KernelConfig` | Auto-connect kernel config |
| `showToolbar` | `boolean` | Show/hide toolbar (default: true) |
| `showLineNumbers` | `boolean` | Show line numbers (default: true) |
| `readOnly` | `boolean` | Disable editing (default: false) |
| `virtualizationThreshold` | `number` | Cell count for virtualization (default: 50) |

### Exposed notebook methods

```tsx
import { useTemplateRef } from 'vue'
import { Notebook } from '@trex/notebook'

const notebookRef = useTemplateRef<InstanceType<typeof Notebook>>('notebook')

// Available methods
notebookRef.value?.getNotebookData()
notebookRef.value?.setNotebookData(data)
notebookRef.value?.addCell('code', position, 'python')
notebookRef.value?.deleteCell(cellId)
notebookRef.value?.moveCell(cellId, newPosition)
notebookRef.value?.runCell(cellId)
notebookRef.value?.runAllCells()
notebookRef.value?.interruptExecution()
notebookRef.value?.undo()
notebookRef.value?.redo()
```

## Tech Stack

- Vue 3 + TypeScript
- Vite
- CodeMirror 6
- Vue Draggable for drag-and-drop
- Atlas UI, Vuetify and Tailwind CSS
- Vitest + Playwright for testing

