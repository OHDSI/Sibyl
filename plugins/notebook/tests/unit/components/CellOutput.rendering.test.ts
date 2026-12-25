import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/vue'
import CellOutput from '@/components/notebook/CellOutput.vue'
import type { CellOutput as Output } from '@/types/notebook'

function renderOutputs(...outputs: Output[]) {
  return render(CellOutput, { props: { outputs } })
}

describe('CellOutput rendering', () => {
  it('shows one rich representation per result in execution order', () => {
    const { container } = renderOutputs(
      {
        type: 'execute_result',
        executionCount: 1,
        data: {
          'text/plain': 'table fallback',
          'image/svg+xml': '<svg><title>unused</title></svg>',
          'text/html': '<table><tr><td>42</td></tr></table>',
        },
      },
      {
        type: 'display_data',
        data: {
          'image/png': 'unused',
          'image/svg+xml': '<svg><title>Survival</title><path d="M0 0L1 1"/></svg>',
        },
      },
      { type: 'display_data', data: { 'text/plain': 'summary' } },
    )
    expect(screen.getByRole('cell')).toHaveTextContent('42')
    expect(container.querySelector('svg path')).toHaveAttribute('d', 'M0 0L1 1')
    expect(screen.queryByRole('img')).toBeNull()
    expect(container.textContent).toBe('42Survivalsummary')
  })

  it('builds a PNG data URL and preserves an already encoded JPEG URL', () => {
    renderOutputs(
      { type: 'display_data', data: { 'image/png': 'iVBORw==', 'image/jpeg': 'fallback' } },
      {
        type: 'execute_result',
        executionCount: 2,
        data: { 'image/jpeg': 'data:image/jpeg;base64,/9j/', 'text/plain': 'fallback' },
      },
    )
    const images = screen.getAllByRole('img', { name: 'Output' })
    expect(images.map(image => image.getAttribute('src'))).toEqual([
      'data:image/png;base64,iVBORw==',
      'data:image/jpeg;base64,/9j/',
    ])
    expect(screen.queryByText('fallback')).toBeNull()
  })

  it('keeps stream and plain text markup literal and separates errors from stderr', () => {
    const { container } = renderOutputs(
      { type: 'stream', name: 'stdout', text: '<b>stdout</b>' },
      { type: 'stream', name: 'stderr', text: 'warning' },
      { type: 'execute_result', executionCount: 3, data: { 'text/plain': '<b>value</b>' } },
      { type: 'error', ename: 'ValueError', evalue: 'bad input', traceback: ['line 1', 'line 2'] },
      { type: 'error', ename: 'Interrupt', evalue: 'cancelled', traceback: [] },
    )
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByText('<b>stdout</b>')).not.toHaveClass('text-destructive')
    expect(screen.getByText('warning')).toHaveClass('text-destructive')
    expect(screen.getByText('ValueError: bad input')).toBeVisible()
    expect(screen.getByText('Interrupt: cancelled')).toBeVisible()
    expect(Array.from(container.querySelectorAll('pre'), node => node.textContent)).toEqual([
      '<b>stdout</b>', 'warning', '<b>value</b>', 'line 1\nline 2',
    ])
  })

  it('previews only oversized text, then expands and collapses it without affecting other output', async () => {
    const boundary = 'a'.repeat(500 * 1024)
    const large = boundary + '!'
    const { container } = renderOutputs(
      { type: 'stream', name: 'stdout', text: boundary },
      { type: 'display_data', data: { 'text/markdown': large, 'text/plain': 'fallback' } },
    )
    const [first, second] = container.querySelectorAll('pre')
    const preview = large.slice(0, 10 * 1024) + '\n...'
    expect(first.textContent).toBe(boundary)
    expect(second.textContent).toBe(preview)
    await fireEvent.click(screen.getByRole('button', { name: /Show more/ }))
    expect(second.textContent).toBe(large)
    await fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
    expect(second.textContent).toBe(preview)
    expect(first.textContent).toBe(boundary)
  })
})
