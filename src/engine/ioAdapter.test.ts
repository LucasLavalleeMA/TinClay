import { describe, expect, it } from 'vitest'
import { parseClipboard, parseClipboardValues } from './ioAdapter'

describe('clipboard parsing', () => {
  it('parses rectangular TSV with both numeric and string cells', () => {
    expect(parseClipboard('1\tname\r\n3\t4\r\n')).toEqual([[1, 'name'], [3, 4]])
  })

  it('preserves empty cells, including trailing cells in a row', () => {
    expect(parseClipboard('1\t\ttext\n\t4\t\n')).toEqual([[1, '', 'text'], ['', 4, '']])
  })

  it('preserves quoted delimiters and embedded newlines in strings', () => {
    expect(parseClipboard('"one\ttwo"\t"line one\nline two"\n')).toEqual([['one\ttwo', 'line one\nline two']])
  })

  it('rejects ragged clipboard data instead of silently shifting cells', () => {
    expect(parseClipboard('1\t2\n3')).toBeUndefined()
    expect(parseClipboardValues([['1', '2'], ['3']])).toBeUndefined()
  })

  it('converts grid clipboard cells while preserving text and blanks', () => {
    expect(parseClipboardValues([['12.5', 'name'], ['', '0']])).toEqual([[12.5, 'name'], ['', 0]])
  })
})
