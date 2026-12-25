/**
 * Unit tests for serialization utilities
 */

import { assert, describe, it, expect } from 'vitest'
import {
  toIpynb,
  fromIpynb,
  parseIpynb,
  serializeIpynb,
} from '@/utils/serialization'
import { createCodeCell, createMarkdownCell, createEmptyNotebook } from '@/types/notebook'
import type { NotebookData } from '@/types/notebook'
import type { IpynbNotebook } from '@/types/ipynb'

describe('serialization', () => {
  describe('toIpynb', () => {
    it('converts empty notebook', () => {
      const notebook = createEmptyNotebook()
      const ipynb = toIpynb(notebook)

      expect(ipynb.nbformat).toBe(4)
      expect(ipynb.nbformat_minor).toBeGreaterThanOrEqual(5)
      expect(ipynb.cells).toEqual([])
      expect(ipynb.metadata.kernelspec).toBeDefined()
    })

    it('converts code cells', () => {
      const notebook: NotebookData = {
        ...createEmptyNotebook(),
        cells: [
          {
            ...createCodeCell('python'),
            source: 'print("hello")',
            executionCount: 1,
            outputs: [
              {
                type: 'stream',
                name: 'stdout',
                text: 'hello\n',
              },
            ],
          },
        ],
      }

      const ipynb = toIpynb(notebook)

      expect(ipynb.cells.length).toBe(1)
      expect(ipynb.cells[0].cell_type).toBe('code')
      expect(ipynb.cells[0].source).toBe('print("hello")')

      const codeCell = ipynb.cells[0] as { outputs: unknown[] }
      expect(codeCell.outputs.length).toBe(1)
    })

    it('converts markdown cells', () => {
      const notebook: NotebookData = {
        ...createEmptyNotebook(),
        cells: [
          {
            ...createMarkdownCell(),
            source: '# Hello World',
          },
        ],
      }

      const ipynb = toIpynb(notebook)

      expect(ipynb.cells.length).toBe(1)
      expect(ipynb.cells[0].cell_type).toBe('markdown')
      expect(ipynb.cells[0].source).toBe('# Hello World')
    })

    it('sets kernelspec based on first code cell language', () => {
      const notebook: NotebookData = {
        ...createEmptyNotebook(),
        cells: [
          {
            ...createCodeCell('r'),
            source: 'print("hello")',
          },
        ],
      }

      const ipynb = toIpynb(notebook)

      expect(ipynb.metadata.kernelspec?.name).toBe('ir')
      expect(ipynb.metadata.kernelspec?.language).toBe('R')
    })
  })

  describe('fromIpynb', () => {
    it('converts empty notebook', () => {
      const ipynb: IpynbNotebook = {
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
        cells: [],
      }

      const notebook = fromIpynb(ipynb)

      expect(notebook.cells).toEqual([])
      expect(notebook.metadata).toBeDefined()
    })

    it('converts code cells', () => {
      const ipynb: IpynbNotebook = {
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
        cells: [
          {
            cell_type: 'code',
            source: 'print("hello")',
            execution_count: 1,
            outputs: [
              {
                output_type: 'stream',
                name: 'stdout',
                text: 'hello\n',
              },
            ],
            metadata: {},
          },
        ],
      }

      const notebook = fromIpynb(ipynb)

      expect(notebook.cells.length).toBe(1)
      expect(notebook.cells[0].type).toBe('code')
      expect(notebook.cells[0].source).toBe('print("hello")')
    })

    it('normalizes source arrays to strings', () => {
      const ipynb: IpynbNotebook = {
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
        cells: [
          {
            cell_type: 'code',
            source: ['line1\n', 'line2\n', 'line3'],
            execution_count: null,
            outputs: [],
            metadata: {},
          },
        ],
      }

      const notebook = fromIpynb(ipynb)

      expect(notebook.cells[0].source).toBe('line1\nline2\nline3')
    })

    it('generates cell IDs if missing', () => {
      const ipynb: IpynbNotebook = {
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
        cells: [
          {
            cell_type: 'markdown',
            source: '# Hello',
            metadata: {},
          },
        ],
      }

      const notebook = fromIpynb(ipynb)

      expect(notebook.cells[0].id).toBeDefined()
      expect(notebook.cells[0].id.length).toBeGreaterThan(0)
    })

    it('detects R language from kernelspec', () => {
      const ipynb: IpynbNotebook = {
        metadata: {
          kernelspec: {
            name: 'ir',
            language: 'R',
            display_name: 'R',
          },
        },
        nbformat: 4,
        nbformat_minor: 5,
        cells: [
          {
            cell_type: 'code',
            source: 'print("hello")',
            execution_count: null,
            outputs: [],
            metadata: {},
          },
        ],
      }

      const notebook = fromIpynb(ipynb)

      expect(notebook.cells[0]).toMatchObject({ type: 'code', language: 'r' })
    })
  })

  describe('parseIpynb / serializeIpynb', () => {
    it('round-trips notebook data', () => {
      const original: NotebookData = {
        ...createEmptyNotebook(),
        cells: [
          {
            ...createCodeCell('python'),
            source: 'x = 1 + 2',
            executionCount: 1,
            outputs: [
              {
                type: 'execute_result',
                executionCount: 1,
                data: { 'text/plain': '3' },
              },
            ],
          },
          {
            ...createMarkdownCell(),
            source: '# Results',
          },
        ],
      }

      const json = serializeIpynb(original)
      const restored = parseIpynb(json)

      expect(restored.cells.length).toBe(2)
      expect(restored.cells[0].source).toBe('x = 1 + 2')
      expect(restored.cells[1].source).toBe('# Results')
    })

    it('produces valid JSON', () => {
      const notebook = createEmptyNotebook()
      const json = serializeIpynb(notebook)

      expect(() => JSON.parse(json)).not.toThrow()
    })
  })

  describe('output conversion', () => {
    it('handles stream output', () => {
      const ipynb: IpynbNotebook = {
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
        cells: [
          {
            cell_type: 'code',
            source: '',
            execution_count: 1,
            outputs: [
              {
                output_type: 'stream',
                name: 'stderr',
                text: 'Warning message',
              },
            ],
            metadata: {},
          },
        ],
      }

      const notebook = fromIpynb(ipynb)
      const cell = notebook.cells[0]

      expect(cell).toMatchObject({
        type: 'code', outputs: [{ type: 'stream', name: 'stderr', text: 'Warning message' }],
      })
    })

    it('handles display_data output', () => {
      const ipynb: IpynbNotebook = {
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
        cells: [
          {
            cell_type: 'code',
            source: '',
            execution_count: 1,
            outputs: [
              {
                output_type: 'display_data',
                data: {
                  'image/png': 'base64data',
                  'text/plain': '<Figure>',
                },
                metadata: {},
              },
            ],
            metadata: {},
          },
        ],
      }

      const notebook = fromIpynb(ipynb)
      const cell = notebook.cells[0]

      expect(cell).toMatchObject({
        type: 'code',
        outputs: [{ type: 'display_data', data: { 'image/png': 'base64data', 'text/plain': '<Figure>' } }],
      })
    })

    it('handles error output', () => {
      const ipynb: IpynbNotebook = {
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
        cells: [
          {
            cell_type: 'code',
            source: '',
            execution_count: 1,
            outputs: [
              {
                output_type: 'error',
                ename: 'ValueError',
                evalue: 'invalid value',
                traceback: ['Traceback...', '  File...', 'ValueError: invalid value'],
              },
            ],
            metadata: {},
          },
        ],
      }

      const notebook = fromIpynb(ipynb)
      const cell = notebook.cells[0]

      expect(cell).toMatchObject({
        type: 'code',
        outputs: [{
          type: 'error', ename: 'ValueError', evalue: 'invalid value',
          traceback: ['Traceback...', '  File...', 'ValueError: invalid value'],
        }],
      })
    })
  })
})

describe('Jupyter interoperability', () => {
  const code = {
    cell_type: 'code' as const, id: 'analysis', metadata: {},
    source: ['estimate = 42\n', 'estimate'], execution_count: 7, outputs: [],
  }

  it.each([
    [{ language_info: { name: 'Python' }, kernelspec: { name: 'virtualenv' } }, 'python'],
    [{ kernelspec: { name: 'virtualenv', language: 'python' } }, 'python'],
    [{ kernelspec: { name: 'virtualenv' } }, 'python'],
    [{ kernelspec: { name: 'ir-4.4' } }, 'r'],
    [{ language_info: { name: 'R' } }, 'r'],
  ] as const)('selects the language from %j', (metadata, language) => {
    const imported = parseIpynb(JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata, cells: [code] }))
    expect(imported.cells[0]).toMatchObject({ type: 'code', language })
  })

  it('preserves structured JSON and plot metadata while joining multiline text', () => {
    const table = [{ cohort: 12, rate: null }, { cohort: 23, rate: 0.2 }]
    const plot = { mark: 'point', data: { values: table } }
    const input = {
      nbformat: 4, nbformat_minor: 5, metadata: { title: 'Incidence' },
      cells: [{ ...code, outputs: [
        { output_type: 'display_data', metadata: { isolated: true }, data: {
          'application/json': table, 'text/html': ['<p>', 'Rates</p>'],
        } },
        { output_type: 'execute_result', execution_count: 7, metadata: {}, data: {
          'application/vnd.vegalite.v5+json': plot, 'text/plain': ['point', ' plot'],
        } },
      ] }],
    }
    const notebook = parseIpynb(JSON.stringify(input))
    expect(notebook.cells[0]).toMatchObject({
      id: 'analysis', source: 'estimate = 42\nestimate', executionState: 'idle',
      outputs: [
        { type: 'display_data', data: { 'application/json': table, 'text/html': '<p>Rates</p>' } },
        { type: 'execute_result', executionCount: 7, data: {
          'application/vnd.vegalite.v5+json': plot, 'text/plain': 'point plot',
        } },
      ],
    })
    const exported = JSON.parse(serializeIpynb(notebook))
    expect(exported.cells[0].outputs).toEqual([
      { output_type: 'display_data', metadata: { isolated: true },
        data: { 'application/json': table, 'text/html': '<p>Rates</p>' } },
      { output_type: 'execute_result', execution_count: 7, metadata: {},
        data: { 'application/vnd.vegalite.v5+json': plot, 'text/plain': 'point plot' } },
    ])
  })

  it('keeps extension outputs readable and skips undefined MIME entries', () => {
    const notebook = fromIpynb({
      nbformat: 4, nbformat_minor: 5, metadata: {},
      cells: [{ ...code, outputs: [{
        output_type: 'display_data', metadata: {},
        data: { 'text/plain': undefined, 'application/x-custom': { count: 1 } },
      }] }],
    })
    expect(notebook.cells[0]).toMatchObject({
      outputs: [{ data: { 'application/x-custom': '{"count":1}' } }],
    })
    const cell = notebook.cells[0]
    assert(cell.type === 'code' && cell.outputs[0].type === 'display_data')
    expect(cell.outputs[0].data).not.toHaveProperty('text/plain')
  })

  it('imports raw cells as non-executable text and unknown outputs as plain text', () => {
    const output = { output_type: 'custom', label: 'score' }
    const notebook = parseIpynb(JSON.stringify({
      nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [
        { cell_type: 'raw', id: 'note', metadata: {}, source: ['raw ', 'text'] },
        { ...code, outputs: [output] },
      ],
    }))
    expect(notebook.cells).toMatchObject([
      { type: 'markdown', id: 'note', source: 'raw text' },
      { type: 'code', outputs: [{ type: 'display_data', data: { 'text/plain': JSON.stringify(output) } }] },
    ])
  })

  it('exports fresh rich outputs with empty metadata and preserves error tracebacks', () => {
    const cell = createCodeCell('python')
    cell.outputs = [
      { type: 'display_data', data: { 'image/png': 'abcd' } },
      { type: 'execute_result', executionCount: 4, data: { 'text/plain': '42' } },
      { type: 'error', ename: 'ValueError', evalue: 'missing', traceback: ['line 1', 'missing'] },
    ]
    const notebook = { ...createEmptyNotebook(), cells: [cell] }
    const exported = JSON.parse(serializeIpynb(notebook))
    expect(exported.cells[0].outputs).toEqual([
      { output_type: 'display_data', data: { 'image/png': 'abcd' }, metadata: {} },
      { output_type: 'execute_result', execution_count: 4, data: { 'text/plain': '42' }, metadata: {} },
      { output_type: 'error', ename: 'ValueError', evalue: 'missing', traceback: ['line 1', 'missing'] },
    ])
  })
})

describe('notebook metadata fidelity', () => {
  it('exports the first code language even when the notebook starts with markdown', () => {
    const notebook = createEmptyNotebook()
    notebook.cells = [createMarkdownCell(), createCodeCell('r'), createCodeCell('python')]
    const file = toIpynb(notebook)
    expect(file.metadata.kernelspec).toEqual({ display_name: 'R', name: 'ir', language: 'R' })
    expect(file.metadata.language_info).toEqual({ name: 'r' })
  })

  it('keeps creation metadata and Python kernel details across a file round trip', () => {
    const original = createEmptyNotebook()
    original.metadata.title = 'Drug exposure'
    original.metadata.createdAt = '2026-01-01T00:00:00.000Z'
    original.cells = [createCodeCell('python')]
    const file = toIpynb(original)
    expect(file.metadata.kernelspec).toEqual({ display_name: 'Python 3', name: 'python3', language: 'python' })
    expect(file.metadata.language_info).toEqual({ name: 'python' })
    expect(fromIpynb(file).metadata).toMatchObject({
      title: 'Drug exposure', createdAt: '2026-01-01T00:00:00.000Z', kernelId: 'python3',
    })
    expect(fromIpynb({ ...file, metadata: {} }).metadata.title).toBe('Untitled')
  })

  it.each([
    [{ kernelspec: { name: 'ir' } }, 'r'],
    [{ kernelspec: { name: 'pair-1' } }, 'python'],
    [{ kernelspec: { name: 'ir', language: 'Python' } }, 'python'],
    [{ kernelspec: { name: 'ir' }, language_info: { name: 'Python' } }, 'python'],
    [{ kernelspec: { name: 'custom', language: 'R' } }, 'r'],
  ] as const)('resolves language hints in %j', (metadata, language) => {
    const cells = [{ cell_type: 'code', source: '', outputs: [], execution_count: null, metadata: {} }]
    expect(parseIpynb(JSON.stringify({ metadata, cells, nbformat: 4, nbformat_minor: 5 })).cells[0])
      .toMatchObject({ type: 'code', language })
  })
})
