import { expect, it } from 'vitest'
import {
  ansiToHtml, estimateOutputSize, getBestMimeType, isHtmlMimeType, isImageMimeType,
  isOutputOversized, stripAnsi, toImageDataUrl, truncateText,
} from '@/utils/output-renderer'

it('prefers rich output and preserves an existing image data URL', () => {
  const bundle = { 'text/plain': 'plot', 'image/png': 'AA==' }
  expect(getBestMimeType({})).toBe('text/plain')
  expect(isImageMimeType(getBestMimeType(bundle))).toBe(true)
  expect(isHtmlMimeType(getBestMimeType({ ...bundle, 'text/html': '<b>plot</b>' }))).toBe(true)
  const url = toImageDataUrl(bundle['image/png'], 'image/png')
  expect(url).toBe('data:image/png;base64,AA==')
  expect(toImageDataUrl(url, 'image/png')).toBe(url)
})

it('truncates only beyond the limit and counts structured values', () => {
  const bundle = { 'text/plain': 'abc', 'application/json': [1, 2] }
  expect(estimateOutputSize(bundle)).toBe(8)
  expect(isOutputOversized(bundle, 8)).toBe(false)
  expect(isOutputOversized(bundle, 7)).toBe(true)
  expect(truncateText('abc', 3)).toEqual({ text: 'abc', truncated: false })
  expect(truncateText('abcd', 3)).toEqual({ text: 'abc\n... (output truncated)', truncated: true })
})

it('escapes markup while translating terminal colors and closing open spans', () => {
  const output = '\x1b[31m<b>&\x1b[0m done \x1b[1;92mok'
  expect(stripAnsi(output)).toBe('<b>& done ok')
  expect(ansiToHtml(output)).toBe(
    '<span class="ansi-red">&lt;b&gt;&amp;</span> done <span class="ansi-bright-green">ok</span>'
  )
})
