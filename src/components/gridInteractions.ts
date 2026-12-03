import type { CellFormat, CellValue, VariableBlock } from '../types/workspace'
import type { Item } from '@glideapps/glide-data-grid'
import type { CellAddress } from '../engine/spatial'

export function labelCopyData(block: Pick<VariableBlock, 'displayName' | 'symbol' | 'mode' | 'format'>): string {
  const name = block.displayName === block.symbol ? block.displayName : `${block.displayName} (${block.symbol})`
  return `${name}${block.format.unit ? ` · ${block.format.unit}` : ''}`
}

export function formatShortcutPatch(key: string, format: CellFormat | undefined): Partial<CellFormat> | undefined {
  const property = key.toLowerCase() === 'b' ? 'bold' : key.toLowerCase() === 'i' ? 'italic' : key.toLowerCase() === 'u' ? 'underline' : undefined
  return property ? { [property]: !format?.[property] } : undefined
}

export function parseCellValueInput(input: string): CellValue {
  const trimmed = input.trim()
  if (!trimmed) return input
  const number = Number(trimmed)
  return Number.isFinite(number) ? number : input
}

export function pasteIntoExisting(
  item: Item,
  values: CellValue[][],
  target: CellAddress | undefined,
  pasteValuesAt: (row: number, col: number, values: CellValue[][]) => void,
  addresses: ReadonlyMap<string, CellAddress>,
): boolean {
  if (!target || target.role === 'label') return false
  const crossesBlocks = values.some((row, r) => row.some((_, c) => {
    const address = addresses.get(`${item[0] + c},${item[1] + r}`)
    return address !== undefined && address.symbol !== target.symbol
  }))
  if (target.role === 'value' || crossesBlocks || values.some((row) => row.some((value) => value !== ''))) {
    pasteValuesAt(item[1], item[0], values)
  }
  return true
}

export function placementForNewValue(item: Item, addresses: ReadonlyMap<string, CellAddress>): {
  anchor: VariableBlock['anchor']
  labelPlacement: 'above' | 'left'
  labelCell: Item
} {
  const [col, row] = item
  if (!Number.isSafeInteger(col) || !Number.isSafeInteger(row) || col < 0 || row < 0 || addresses.has(`${col},${row}`)) {
    throw new Error('The value cell is not available.')
  }
  if (row > 0 && !addresses.has(`${col},${row - 1}`)) {
    return { anchor: { row: row - 1, col }, labelPlacement: 'above', labelCell: [col, row - 1] }
  }
  if (col > 0 && !addresses.has(`${col - 1},${row}`)) {
    return { anchor: { row, col: col - 1 }, labelPlacement: 'left', labelCell: [col - 1, row] }
  }
  // At the grid edge or when neighboring cells are occupied, retain the previous
  // behavior: the entered cell becomes the label and the value is adjacent.
  if (!addresses.has(`${col},${row + 1}`)) {
    return { anchor: { row, col }, labelPlacement: 'above', labelCell: item }
  }
  if (!addresses.has(`${col + 1},${row}`)) {
    return { anchor: { row, col }, labelPlacement: 'left', labelCell: item }
  }
  throw new Error('Cannot create a variable here: no adjacent name or value cell is available.')
}
