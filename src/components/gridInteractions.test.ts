import { describe, expect, it, vi } from 'vitest'
import type { VariableBlock } from '../types/workspace'
import { assertVacant, blockCells, spatialIndex } from '../engine/spatial'
import { createBlock } from '../engine/workspace'
import { formatShortcutPatch, labelCopyData, parseCellValueInput, pasteIntoExisting, placementForNewValue } from './gridInteractions'

describe('grid interactions', () => {
  it('omits the derived-formula indicator from copied label text', () => {
    const block: Pick<VariableBlock, 'displayName' | 'symbol' | 'mode' | 'format'> = {
      displayName: 'Energy',
      symbol: 'E',
      mode: 'derived',
      format: { style: 'general', decimals: 2, alignDecimal: false, unit: 'J' },
    }

    expect(labelCopyData(block)).toBe('Energy (E) · J')
  })

  it.each([
    ['b', 'bold'],
    ['I', 'italic'],
    ['u', 'underline'],
  ] as const)('toggles Ctrl+%s formatting based on the active cell', (key, property) => {
    expect(formatShortcutPatch(key, {})).toEqual({ [property]: true })
    expect(formatShortcutPatch(key, { [property]: true })).toEqual({ [property]: false })
    expect(formatShortcutPatch('x', {})).toBeUndefined()
  })

  it('keeps entered text while parsing finite numbers', () => {
    expect(parseCellValueInput(' 12.5 ')).toBe(12.5)
    expect(parseCellValueInput('north')).toBe('north')
    expect(parseCellValueInput('  north  ')).toBe('  north  ')
    expect(parseCellValueInput('')).toBe('')
  })

  it('routes a rectangular paste at a value cell using grid coordinates', () => {
    const paste = vi.fn()
    const values = [[1, 'text'], ['', 4]]
    expect(pasteIntoExisting([4, 5], values, { symbol: 'A', row: 1, col: 0, role: 'value' }, paste, new Map())).toBe(true)
    expect(paste).toHaveBeenCalledOnce()
    expect(paste).toHaveBeenCalledWith(5, 4, values)
  })

  it('keeps blank and label targets available for block creation and handles blank value clears', () => {
    const paste = vi.fn()
    expect(pasteIntoExisting([4, 5], [[1]], undefined, paste, new Map())).toBe(false)
    expect(pasteIntoExisting([4, 5], [[1]], { symbol: 'A', row: 0, col: 0, role: 'label' }, paste, new Map())).toBe(false)
    expect(pasteIntoExisting([4, 5], [['']], { symbol: 'A', row: 0, col: 0, role: 'value' }, paste, new Map())).toBe(true)
    expect(paste).toHaveBeenCalledWith(5, 4, [['']])
    paste.mockClear()
    const ghost = { symbol: 'A', row: 1, col: 0, role: 'ghost' } as const
    expect(pasteIntoExisting([4, 5], [['']], ghost, paste, new Map())).toBe(true)
    expect(paste).not.toHaveBeenCalled()
    expect(pasteIntoExisting([4, 5], [[6]], ghost, paste, new Map())).toBe(true)
    expect(paste).toHaveBeenCalledWith(5, 4, [[6]])
    paste.mockClear()
    const addresses = new Map([['5,5', { symbol: 'B', row: 0, col: 0, role: 'value' } as const]])
    expect(pasteIntoExisting([4, 5], [['', '']], ghost, paste, addresses)).toBe(true)
    expect(paste).toHaveBeenCalledWith(5, 4, [['', '']])
  })

  it('places a new value at the entered cell and selects its name above', () => {
    const placement = placementForNewValue([4, 5], new Map())
    const block = createBlock({ displayName: 'Value', symbol: 'Value', mode: 'root', data: [[42]], ...placement })
    expect(placement.labelCell).toEqual([4, 4])
    expect(blockCells(block).map(({ col, row, address }) => [col, row, address.role])).toEqual([
      [4, 4, 'label'], [4, 5, 'value'],
    ])
    expect(block.data).toEqual([[42]])
    expect(() => assertVacant(block, {})).not.toThrow()
  })

  it('uses the left label when above is outside the grid or occupied', () => {
    expect(placementForNewValue([4, 0], new Map())).toEqual({
      anchor: { row: 0, col: 3 }, labelPlacement: 'left', labelCell: [3, 0],
    })
    const other = createBlock({ displayName: 'Other', symbol: 'Other', mode: 'root', anchor: { row: 3, col: 4 } })
    const placement = placementForNewValue([4, 5], spatialIndex({ Other: other }))
    const block = createBlock({ displayName: 'Value', symbol: 'Value', mode: 'root', data: [[42]], ...placement })
    expect(placement.labelCell).toEqual([3, 5])
    expect(blockCells(block).map(({ col, row, address }) => [col, row, address.role])).toEqual([
      [3, 5, 'label'], [4, 5, 'value'],
    ])
    expect(() => assertVacant(block, { Other: other })).not.toThrow()
  })

  it('falls back to the original label-first placement at the top-left corner', () => {
    const placement = placementForNewValue([0, 0], new Map())
    const block = createBlock({ displayName: 'Value', symbol: 'Value', mode: 'root', data: [[42]], ...placement })
    expect(placement.labelCell).toEqual([0, 0])
    expect(blockCells(block).map(({ col, row, address }) => [col, row, address.role])).toEqual([
      [0, 0, 'label'], [0, 1, 'value'],
    ])
  })

  it('falls back below or right when both possible name cells are occupied', () => {
    const above = createBlock({ displayName: 'Above', symbol: 'Above', mode: 'root', anchor: { row: 3, col: 4 } })
    const left = createBlock({ displayName: 'Left', symbol: 'Left', mode: 'root', anchor: { row: 5, col: 3 }, labelPlacement: 'none' })
    const below = createBlock({ displayName: 'Below', symbol: 'Below', mode: 'root', anchor: { row: 6, col: 4 }, labelPlacement: 'none' })
    expect(placementForNewValue([4, 5], spatialIndex({ Above: above, Left: left }))).toEqual({
      anchor: { row: 5, col: 4 }, labelPlacement: 'above', labelCell: [4, 5],
    })
    expect(placementForNewValue([4, 5], spatialIndex({ Above: above, Left: left, Below: below }))).toEqual({
      anchor: { row: 5, col: 4 }, labelPlacement: 'left', labelCell: [4, 5],
    })
    const right = createBlock({ displayName: 'Right', symbol: 'Right', mode: 'root', anchor: { row: 5, col: 5 }, labelPlacement: 'none' })
    expect(() => placementForNewValue([4, 5], spatialIndex({ Above: above, Left: left, Below: below, Right: right }))).toThrow(/no adjacent/)
    expect(() => placementForNewValue([4, 4], spatialIndex({ Above: above }))).toThrow(/value cell/)
  })

  it('treats a neighboring vector ghost as occupied', () => {
    const vector = createBlock({ displayName: 'Vector', symbol: 'Vector', mode: 'root', anchor: { row: 0, col: 4 }, data: [[1], [2]] })
    const placement = placementForNewValue([5, 3], spatialIndex({ Vector: vector }))
    expect(placement).toEqual({ anchor: { row: 2, col: 5 }, labelPlacement: 'above', labelCell: [5, 2] })
    expect(() => placementForNewValue([4, 3], spatialIndex({ Vector: vector }))).toThrow(/value cell/)
  })
})
