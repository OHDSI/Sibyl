import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/vue'
import Cell from '@/components/notebook/Cell.vue'
import type { CellData } from '@/types/notebook'

const codeCell: CellData = {
  id: 'c1',
  type: 'code',
  language: 'python',
  source: 'print(1)',
  executionCount: null,
  executionState: 'idle',
  outputs: [],
}

describe('Cell', () => {
  it('renders a code cell with the language label', () => {
    render(Cell, { props: { cell: codeCell, isSelected: false } })
    // The type label appears (Python)
    expect(screen.getAllByText('Python').length).toBeGreaterThan(0)
  })
})

it('dispatches cell actions without changing selection', async () => {
  const { emitted } = render(Cell, {
    props: { cell: codeCell, isSelected: true, canMoveUp: true, canMoveDown: true },
  })
  await fireEvent.click(screen.getByTitle(/^Run cell/))
  await fireEvent.click(screen.getByTitle('Move up'))
  await fireEvent.click(screen.getByTitle('Move down'))
  expect(emitted().select).toBeUndefined()
  for (const event of ['moveUp', 'moveDown', 'run']) expect(emitted()[event]).toHaveLength(1)
})
