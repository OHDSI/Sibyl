import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/vue'
import { deleteCharBackward, undo } from '@codemirror/commands'
import { language } from '@codemirror/language'
import { python } from '@codemirror/lang-python'
import { markdown } from '@codemirror/lang-markdown'
import { EditorView } from '@codemirror/view'
import CodeMirrorEditor from '@/components/ui/CodeMirrorEditor.vue'

function mountedView() {
  const view = EditorView.findFromDOM(screen.getByRole('textbox'))
  if (!view) throw new Error('Expected a mounted CodeMirror view')
  return view
}

describe('CodeMirrorEditor interactions', () => {
  it('emits the edited document once and keeps the cursor when the parent echoes it', async () => {
    const { emitted, rerender } = render(CodeMirrorEditor, { props: { modelValue: 'a + b' } })
    const view = mountedView()
    view.dispatch({ changes: { from: 0, to: 1, insert: 'total' }, selection: { anchor: 5 } })
    expect(emitted()['update:modelValue']).toEqual([['total + b']])

    await rerender({ modelValue: 'total + b' })
    expect(view.state.selection.main.head).toBe(5)
    expect(emitted()['update:modelValue']).toEqual([['total + b']])

    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe('a + b')
    expect(emitted()['update:modelValue']).toEqual([['total + b'], ['a + b']])
  })

  it('blocks editing commands while locked, accepts external content and unlocks in place', async () => {
    const { rerender, emitted } = render(CodeMirrorEditor, { props: { modelValue: 'old' } })
    const view = mountedView()
    view.dispatch({ selection: { anchor: 3 } })
    await rerender({ editable: false })
    expect(view.contentDOM).toHaveAttribute('contenteditable', 'false')
    expect(deleteCharBackward(view)).toBe(false)
    expect(view.state.doc.toString()).toBe('old')
    expect(emitted()['update:modelValue']).toBeUndefined()

    await rerender({ modelValue: 'new!' })
    expect(view.state.doc.toString()).toBe('new!')
    expect(view.state.readOnly).toBe(true)
    await rerender({ editable: true })
    expect(view.contentDOM).toHaveAttribute('contenteditable', 'true')
    view.dispatch({ selection: { anchor: 4 } })
    expect(deleteCharBackward(view)).toBe(true)
    expect(view.state.doc.toString()).toBe('new')
    expect(emitted()['update:modelValue'].at(-1)).toEqual(['new'])
  })

  it('leaves Shift+Enter to the notebook and still inserts a newline on Enter', () => {
    render(CodeMirrorEditor, { props: { modelValue: 'x' } })
    const view = mountedView()
    view.dispatch({ selection: { anchor: 1 } })
    const press = (shiftKey: boolean) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', keyCode: 13, shiftKey, bubbles: true, cancelable: true,
      })
      view.contentDOM.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(press(true)).toBe(false)
    expect(view.state.doc.toString()).toBe('x')
    expect(press(false)).toBe(true)
    expect(view.state.doc.toString()).toBe('x\n')
  })

  it('switches language without discarding selection, theme or read-only mode', async () => {
    const { rerender } = render(CodeMirrorEditor, {
      props: {
        modelValue: '# Heading',
        extensions: [python()],
        editable: false,
        theme: EditorView.theme({}, { dark: true }),
        tabSize: 2,
        showLineNumbers: false,
        foldGutter: false,
        autocomplete: false,
      },
    })
    const view = mountedView()
    expect(view.state.facet(language)?.name).toBe('python')
    view.dispatch({ selection: { anchor: 2, head: 9 } })
    await rerender({ extensions: [markdown()] })
    expect(view.state.facet(language)?.name).toBe('markdown')
    expect(view.state.sliceDoc(2, 9)).toBe('Heading')
    expect(view.state.selection.main).toMatchObject({ anchor: 2, head: 9 })
    expect(view.state.readOnly).toBe(true)
    expect(view.state.facet(EditorView.darkTheme)).toBe(true)
    expect(view.state.tabSize).toBe(2)
    expect(view.dom.querySelector('.cm-gutters')).toBeNull()
  })

  it('reports focus transitions without changing the document and destroys the view on unmount', () => {
    // Testing Library unwraps the Vue host after mounting, which drops autofocus.
    const wrapper = mount(CodeMirrorEditor, {
      attachTo: document.body,
      props: { modelValue: 'a', autoFocus: true },
    })
    const view = mountedView()
    try {
      expect(view.contentDOM).toHaveFocus()
      // Flush CodeMirror focus changes synchronously without editing the document.
      view.dispatch({})
      expect(wrapper.emitted('focus')).toHaveLength(1)
      view.contentDOM.blur()
      view.dispatch({})
      expect(wrapper.emitted('blur')).toHaveLength(1)
      expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    } finally {
      wrapper.unmount()
    }
    expect(view.dom.parentNode).toBeNull()
  })
})
