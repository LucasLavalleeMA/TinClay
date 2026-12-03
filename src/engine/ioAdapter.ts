import Papa from 'papaparse'
import type { CellValue, VariableBlock } from '../types/workspace'
import { createBlock } from './workspace'
import { isEmptyValue } from './missingValues'

function splitHeader(header: string): { displayName: string; unit?: string } {
  const match = header.trim().match(/^(.*?)\s*\(([^()]*)\)\s*$/)
  return {
    displayName: (match?.[1] ?? header).trim() || 'Variable',
    ...(match?.[2]?.trim() ? { unit: match[2].trim() } : {}),
  }
}

export function toSymbol(displayName: string): string {
  const symbol = displayName.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_')
  const valid = /^[A-Za-z]/.test(symbol) ? symbol : `x_${symbol}`
  return valid || 'Variable'
}

export function importCsv(
  text: string,
  anchor: { row: number; col: number },
  existingSymbols: Iterable<string> = [],
  source?: { reference: string; name: string },
): VariableBlock[] {
  const parsed = Papa.parse<string[]>(text, {
    header: false,
    dynamicTyping: false,
    skipEmptyLines: false,
  })
  const errors = parsed.errors.filter((error) => error.code !== 'UndetectableDelimiter')
  if (errors.length > 0) {
    throw new Error(errors.map((error) => error.message).join('; '))
  }
  const [headerRow, ...dataRows] = parsed.data
  if (/\r?\n$/.test(text) && dataRows.at(-1)?.every((value) => value === null || value === undefined || value === '')) dataRows.pop()
  if (!headerRow?.length) {
    throw new Error('CSV must include a header row.')
  }
  const headers = headerRow.map((value) => String(value ?? '').trim())

  const used = new Set(existingSymbols)
  return headers.flatMap((header, index) => {
    const rawValues = dataRows.map((row) => row[index] ?? '')
    const isBlank = (value: string) => value.trim() === ''
    const numericColumn = rawValues.filter((value) => !isBlank(value)).every((value) => Number.isFinite(Number(value.trim())))
    const values: Array<CellValue | ''> = rawValues.map((value) => {
      if (isBlank(value)) return ''
      return numericColumn ? Number(value.trim()) : value
    })
    if (!values.length) return []
    const allBlank = values.every((value) => value === '')

    const details = splitHeader(header)
    const base = toSymbol(details.displayName)
    let symbol = base
    let suffix = 2
    while (used.has(symbol)) symbol = `${base}_${suffix++}`
    used.add(symbol)

    const block = createBlock({
        displayName: details.displayName,
        symbol,
        mode: 'root',
        anchor: { row: anchor.row, col: anchor.col + index },
        data: values.map((value) => [value === '' ? 0 : value]),
        unfilled: allBlank,
        format: details.unit ? { unit: details.unit } : undefined,
      })
    const emptyCells: Array<[number, number]> = []
    values.forEach((value, row) => { if (value === '') emptyCells.push([row, 0]) })
    if (emptyCells.length && !allBlank) block.emptyCells = emptyCells
    if (source) block.importSource = { ...source, column: index, originalData: block.data.map((row) => [...row]), originalEmptyCells: emptyCells }
    return [block]
  })
}

export function exportCsv(blocks: VariableBlock[]): string {
  const columns = blocks.filter((block) => block.shape.type !== 'scalar')
  if (columns.length === 0) throw new Error('Select at least one vector or matrix to export.')

  const rows: Record<string, CellValue | ''>[] = []
  const rowCount = Math.max(...columns.map((block) => block.data.length))
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const row: Record<string, CellValue | ''> = {}
    for (const block of columns) {
      block.data[rowIndex]?.forEach((value, columnIndex) => {
        const key = block.shape.type === 'matrix'
          ? `${block.displayName}_${columnIndex + 1}`
          : block.displayName
        row[key] = isEmptyValue(block, rowIndex, columnIndex) ? '' : value
      })
    }
    rows.push(row)
  }
  return Papa.unparse(rows, { quotes: (value) => value === '' })
}

export type ClipboardCell = CellValue | ''

const clipboardNumberParts = new Intl.NumberFormat().formatToParts(12345.6)
const clipboardGroupSeparator = clipboardNumberParts.find((part) => part.type === 'group')?.value
const clipboardDecimalSeparator = clipboardNumberParts.find((part) => part.type === 'decimal')?.value ?? '.'
const clipboardGroupPattern = clipboardGroupSeparator ? new RegExp(escapeRegExp(clipboardGroupSeparator), 'g') : /$^/
const clipboardDecimalPattern = clipboardDecimalSeparator === '.' ? /$^/ : new RegExp(escapeRegExp(clipboardDecimalSeparator), 'g')

function parseClipboardCell(cell: string): ClipboardCell {
  if (cell === '') return ''
  const text = cell.trim()
  if (!text) return cell

  const normalized = text
    .replace(clipboardGroupPattern, '')
    .replace(clipboardDecimalPattern, '.')
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(normalized)) {
    const value = Number(normalized)
    if (Number.isFinite(value)) return value
  }
  return cell
}

function rectangularClipboardValues(rows: readonly (readonly string[])[]): ClipboardCell[][] | undefined {
  if (!rows.length || !rows[0]?.length || rows.some((row) => row.length !== rows[0].length)) return undefined
  return rows.map((row) => row.map(parseClipboardCell))
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function parseClipboard(text: string): ClipboardCell[][] | undefined {
  // Clipboard exports commonly end with one record delimiter; preserve preceding blank rows/cells.
  const content = text.replace(/(?:\r\n|\n|\r)$/, '')
  if (!content) return undefined
  const parsed = Papa.parse<string[]>(content, {
    header: false,
    dynamicTyping: false,
    skipEmptyLines: false,
    ...(content.includes('\t') ? { delimiter: '\t' } : {}),
  })
  if (parsed.errors.some((error) => error.code !== 'UndetectableDelimiter')) return undefined
  return rectangularClipboardValues(parsed.data)
}

export function parseClipboardValues(values: readonly (readonly string[])[]): ClipboardCell[][] | undefined {
  return rectangularClipboardValues(values)
}
