import type { CellValue, CsvImportSource, VariableBlock, Workspace } from '../types/workspace'
import { recalculateWorkspace } from './dag'
import { evaluateFormula, getFormulaSymbols, isValidSymbol } from './evaluator'
import { blockCells } from './spatial'
import { parseWorkspace } from './storageAdapter'
import { newBlankWorkspace } from './templates'
import { createBlock } from './workspace'
import { importCsv } from './ioAdapter'
import { isEmptyValue } from './missingValues'
import { inferShape } from './shapes'

const directive = '%@tinclay-workspace '

interface ScriptImport {
  reference: string
  name: string
  column: number
  sourceRows: number
  overrides: Array<[number, number, CellValue, boolean]>
}

function literal(value: CellValue): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value)
}

function expressionFor(block: VariableBlock): string {
  if (block.mode === 'derived') return block.formula.replace(/\r?\n/g, ' ').trim() || '0'
  if (block.importSource) {
    const source = block.importSource
    return `importcolumn(${JSON.stringify(source.reference)}, ${source.column + 1}, ${JSON.stringify(source.name)})`
  }
  if (block.data.length === 1 && block.data[0]?.length === 1) return literal(block.data[0][0])
  return `[${block.data.map((row) => row.map(literal).join(', ')).join('; ')}]`
}

export function workspaceToScript(workspace: Workspace): string {
  const { editorComments, ...snapshot } = workspace
  const comments = editorComments ?? []
  const imports: Record<string, ScriptImport> = {}
  const linked = new Set(Object.values(snapshot.blocks).filter((block) => block.mode === 'root' && block.importSource).map((block) => block.symbol))
  let grew = true
  while (grew) {
    grew = false
    for (const block of Object.values(snapshot.blocks)) {
      if (block.mode !== 'derived' || block.error || linked.has(block.symbol)) continue
      if (getFormulaSymbols(block.formula).some((symbol) => linked.has(symbol))) {
        linked.add(block.symbol)
        grew = true
      }
    }
  }
  const blocks = Object.fromEntries(Object.entries(snapshot.blocks).map(([symbol, block]) => {
    if (!block.importSource) {
      if (block.mode === 'derived' && linked.has(symbol)) return [symbol, { ...block, data: block.data.map((row) => row.map(() => 0)) }]
      return [symbol, block]
    }
    if (block.mode !== 'root') {
      const { importSource: _source, ...rest } = block
      if (linked.has(symbol)) return [symbol, { ...rest, data: rest.data.map((row) => row.map(() => 0)) }]
      return [symbol, rest]
    }
    const { importSource, data, ...rest } = block
    const overrides: ScriptImport['overrides'] = []
    data.forEach((row, r) => row.forEach((value, c) => {
      const missing = isEmptyValue(block, r, c)
      const originalMissing = importSource.originalEmptyCells?.some(([row, col]) => row === r && col === c) ?? false
      if (importSource.originalData[r]?.[c] !== value || missing !== originalMissing) overrides.push([r, c, value, missing])
    }))
    imports[symbol] = { reference: importSource.reference, name: importSource.name, column: importSource.column, sourceRows: importSource.originalData.length, overrides }
    return [symbol, { ...rest, data: data.map((row) => row.map(() => 0)) }]
  }))
  return [
    '% TinClay workspace script',
    ...comments,
    `${directive}${JSON.stringify({ workspace: { ...snapshot, blocks }, imports })}`,
    ...Object.values(workspace.blocks).map((block) => `${block.symbol} = ${expressionFor(block)};`),
    '',
  ].join('\n')
}

function splitComment(line: string): [string, string | undefined] {
  let quote = ''
  let escaped = false
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]
    if (escaped) { escaped = false; continue }
    if (quote && character === '\\') { escaped = true; continue }
    if (quote && character === quote) { quote = ''; continue }
    if (!quote && (character === '"' || character === "'")) { quote = character; continue }
    if (!quote && character === '%' && line.slice(0, index).trimEnd().endsWith(';')) {
      return [line.slice(0, index), line.slice(index)]
    }
  }
  return [line, undefined]
}

function validateBlock(symbol: string, block: VariableBlock): void {
  if (!block || typeof block !== 'object' || block.symbol !== symbol || !isValidSymbol(symbol) ||
      typeof block.id !== 'string' || !block.id || typeof block.displayName !== 'string' ||
      !['root', 'derived'].includes(block.mode) || typeof block.formula !== 'string' ||
      !block.anchor || !Number.isSafeInteger(block.anchor.row) || !Number.isSafeInteger(block.anchor.col) ||
      block.anchor.row < 0 || block.anchor.col < 0 || !['above', 'left', 'none'].includes(block.labelPlacement) ||
      !block.format || !block.shape || !Array.isArray(block.data) || !block.data.length ||
      !Array.isArray(block.data[0]) || !block.data[0].length ||
      block.data.some((row) => !Array.isArray(row) || row.length !== block.data[0].length ||
        row.some((value) => typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))))) {
    throw new Error(`Invalid workspace metadata for ${symbol}.`)
  }
}

function findAnchor(block: VariableBlock, occupied: Record<string, VariableBlock>): VariableBlock['anchor'] {
  const cells = new Set(Object.values(occupied).flatMap((item) => blockCells(item).map(({ row, col }) => `${col},${row}`)))
  for (let col = 0; col < 100_000; col += 1) {
    const candidate = { ...block, anchor: { row: 0, col } }
    if (blockCells(candidate).every((cell) => !cells.has(`${cell.col},${cell.row}`))) return candidate.anchor
  }
  throw new Error('No space is available for the new variable.')
}

function parseImportExpression(expression: string): Omit<CsvImportSource, 'originalData'> | undefined {
  const match = expression.match(/^importcolumn\(\s*("(?:\\.|[^"\\])*")\s*,\s*(\d+)\s*,\s*("(?:\\.|[^"\\])*")\s*\)$/)
  if (!match) return undefined
  const reference: unknown = JSON.parse(match[1])
  const name: unknown = JSON.parse(match[3])
  const column = Number(match[2]) - 1
  if (typeof reference !== 'string' || !reference || typeof name !== 'string' || !name ||
      !Number.isSafeInteger(column) || column < 0) throw new Error('Invalid CSV import command.')
  return { reference, name, column }
}

export function relinkScriptImport(script: string, symbol: string, source: Omit<CsvImportSource, 'originalData' | 'originalEmptyCells'>): string {
  if (!isValidSymbol(symbol)) throw new Error('Enter the symbol of the CSV variable in the script.')
  const lines = script.split(/\r?\n/)
  const index = lines.findIndex((line) => new RegExp(`^\\s*${symbol}\\s*=`).test(line))
  if (index < 0) throw new Error(`No assignment for ${symbol} was found in the script.`)
  const [code, comment] = splitComment(lines[index])
  const match = code.trim().match(/^[A-Za-z][A-Za-z0-9_]*\s*=\s*(.+?)\s*;?\s*$/)
  const previous = match && parseImportExpression(match[1].replace(/;\s*$/, '').trim())
  if (!previous) throw new Error(`${symbol} is not an importcolumn assignment.`)
  const metadataIndex = lines.findIndex((line) => line.trim().startsWith(directive))
  if (metadataIndex >= 0) {
    const metadata: unknown = JSON.parse(lines[metadataIndex].trim().slice(directive.length))
    if (!metadata || typeof metadata !== 'object' || !('imports' in metadata) || !isRecord(metadata.imports)) {
      throw new Error('Invalid workspace metadata.')
    }
    const imports: Record<string, unknown> = metadata.imports
    const recorded = imports[symbol]
    if (recorded !== undefined) {
      if (!recorded || typeof recorded !== 'object' || !('reference' in recorded) || !('name' in recorded) || !('column' in recorded) ||
          recorded.reference !== previous.reference || recorded.name !== previous.name || recorded.column !== previous.column) {
        throw new Error(`CSV metadata for ${symbol} does not match its assignment.`)
      }
      imports[symbol] = { ...recorded, ...source }
    }
    lines[metadataIndex] = `${directive}${JSON.stringify(metadata)}`
  }
  lines[index] = `${symbol} = importcolumn(${JSON.stringify(source.reference)}, ${source.column + 1}, ${JSON.stringify(source.name)});${comment ? ` ${comment}` : ''}`
  return lines.join('\n')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function scriptToWorkspace(
  script: string,
  readCsv: (reference: string) => Promise<string> = async () => { throw new Error('Relink the CSV file before applying this script.') },
): Promise<Workspace> {
  let workspace: Workspace | undefined
  let imports: Record<string, ScriptImport> = {}
  const comments: string[] = []
  const assignments: Array<{ symbol: string; expression: string; line: number }> = []
  for (const [index, raw] of script.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || line === '% TinClay workspace script') continue
    if (line.startsWith(directive)) {
      if (workspace) throw new Error(`Line ${index + 1}: duplicate workspace metadata.`)
      try {
        const metadata: unknown = JSON.parse(line.slice(directive.length))
        if (!metadata || typeof metadata !== 'object' || !('workspace' in metadata) || !('imports' in metadata) ||
            !metadata.imports || typeof metadata.imports !== 'object' || Array.isArray(metadata.imports)) {
          throw new Error('Invalid workspace metadata.')
        }
        workspace = parseWorkspace(JSON.stringify(metadata.workspace))
        for (const [symbol, entry] of Object.entries(metadata.imports)) {
          if (!entry || typeof entry !== 'object' || !('reference' in entry) || typeof entry.reference !== 'string' || !entry.reference ||
              !('name' in entry) || typeof entry.name !== 'string' || !entry.name || !('column' in entry) ||
              typeof entry.column !== 'number' || !Number.isSafeInteger(entry.column) || entry.column < 0 ||
              !('sourceRows' in entry) || typeof entry.sourceRows !== 'number' || !Number.isSafeInteger(entry.sourceRows) || entry.sourceRows < 1 ||
              !('overrides' in entry) || !Array.isArray(entry.overrides)) {
            throw new Error(`Invalid CSV metadata for ${symbol}.`)
          }
          const overrides: ScriptImport['overrides'] = entry.overrides.map((change: unknown) => {
            if (!Array.isArray(change) || change.length !== 4 ||
                typeof change[0] !== 'number' || !Number.isSafeInteger(change[0]) || change[0] < 0 ||
                typeof change[1] !== 'number' || !Number.isSafeInteger(change[1]) || change[1] < 0 ||
                typeof change[2] !== 'string' && (typeof change[2] !== 'number' || !Number.isFinite(change[2])) ||
                typeof change[3] !== 'boolean') {
              throw new Error(`Invalid CSV metadata for ${symbol}.`)
            }
            return [change[0], change[1], change[2], change[3]]
          })
          imports[symbol] = { reference: entry.reference, name: entry.name, column: entry.column, sourceRows: entry.sourceRows, overrides }
        }
      } catch (error) {
        throw new Error(`Line ${index + 1}: ${error instanceof Error ? error.message : 'Invalid workspace metadata.'}`)
      }
      continue
    }
    if (line.startsWith('%')) { comments.push(raw); continue }
    const [code, comment] = splitComment(raw)
    if (comment) comments.push(comment)
    const match = code.trim().match(/^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+?)\s*;?\s*$/)
    if (!match) throw new Error(`Line ${index + 1}: expected a variable assignment or a comment.`)
    const expression = match[2].replace(/;\s*$/, '').trim()
    if (!isValidSymbol(match[1]) || !expression) throw new Error(`Line ${index + 1}: invalid variable or expression.`)
    if (assignments.some((entry) => entry.symbol === match[1])) throw new Error(`Line ${index + 1}: duplicate variable ${match[1]}.`)
    assignments.push({ symbol: match[1], expression, line: index + 1 })
  }

  const original = workspace ?? newBlankWorkspace()
  const blocks: Record<string, VariableBlock> = {}
  const csvFiles = new Map<string, Promise<string>>()
  const loadColumn = async (source: Omit<CsvImportSource, 'originalData'>): Promise<VariableBlock> => {
    let file = csvFiles.get(source.reference)
    if (!file) { file = readCsv(source.reference); csvFiles.set(source.reference, file) }
    const columns = importCsv(await file, { row: 0, col: 0 })
    const column = columns.find((item) => item.anchor.col === source.column)
    if (!column) throw new Error(`Column ${source.column + 1} is unavailable in ${source.name}.`)
    return column
  }
  for (const { symbol } of assignments) {
    const block = original.blocks[symbol]
    if (block) { validateBlock(symbol, block); blocks[symbol] = { ...block } }
  }
  for (const { symbol, expression, line } of assignments) {
    let block = blocks[symbol]
    if (!block) {
      block = createBlock({ displayName: symbol, symbol, mode: 'root', anchor: { row: 0, col: 0 } })
      block.anchor = findAnchor(block, blocks)
      blocks[symbol] = block
    }
    const source = parseImportExpression(expression)
    const recorded = imports[symbol]
    if (source) {
      try {
        const column = await loadColumn(source)
        const unchanged = recorded && recorded.reference === source.reference && recorded.name === source.name && recorded.column === source.column
        if (unchanged) {
          const previousRows = block.data.length
          const cols = block.data[0].length
          const editedRows = recorded.overrides.reduce((max, [row]) => Math.max(max, row + 1), 0)
          const rows = previousRows === recorded.sourceRows ? Math.max(column.data.length, editedRows) : previousRows
          block.data = Array.from({ length: rows }, (_, r) =>
            Array.from({ length: cols }, (_, c) => column.data[r]?.[c] ?? 0))
          const missing = new Set<string>()
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < cols; c += 1) {
              if (!column.data[r] || c > 0 || isEmptyValue(column, r, c)) missing.add(`${r},${c}`)
            }
          }
          for (const [row, col, value, empty] of recorded.overrides) {
            if (row >= rows || col >= cols) throw new Error(`A saved CSV edit is outside ${symbol}.`)
            block.data[row][col] = value
            if (empty) missing.add(`${row},${col}`)
            else missing.delete(`${row},${col}`)
          }
          block.shape = inferShape(block.data)
          delete block.unfilled
          delete block.emptyCells
          if (missing.size === rows * cols) block.unfilled = true
          else if (missing.size) block.emptyCells = [...missing].map((cell) => {
            const [row, col] = cell.split(',').map(Number)
            return [row, col]
          })
        } else {
          block.data = column.data.map((row) => [...row])
          block.shape = column.shape
          block.unfilled = column.unfilled
          block.emptyCells = column.emptyCells
        }
        block.mode = 'root'
        block.formula = ''
        block.importSource = {
          ...source, originalData: column.data.map((row) => [...row]),
          originalEmptyCells: column.unfilled ? column.data.map((_, row) => [row, 0]) : column.emptyCells ?? [],
        }
        delete block.error
      } catch (error) {
        throw new Error(`Line ${line}: ${error instanceof Error ? error.message : 'Could not load the linked CSV.'}`)
      }
      continue
    }
    if (original.blocks[symbol] && !recorded && expression === expressionFor(block)) continue
    try {
      if (getFormulaSymbols(expression).length) {
        block.mode = 'derived'
        block.formula = expression
      } else {
        const result = evaluateFormula(expression, {})
        if (!result.data.length || !result.data[0]?.length) throw new Error('A variable cannot be empty.')
        block.mode = 'root'
        block.formula = ''
        block.data = result.data
        block.shape = result.shape
      }
      delete block.unfilled
      delete block.emptyCells
      delete block.error
      delete block.importSource
    } catch (error) {
      throw new Error(`Line ${line}: ${error instanceof Error ? error.message : 'Invalid expression.'}`)
    }
  }
  const updated = recalculateWorkspace(blocks)
  const occupied = new Set<string>()
  for (const block of Object.values(updated)) {
    for (const { col, row } of blockCells(block)) {
      const key = `${col},${row}`
      if (occupied.has(key)) throw new Error(`Variable ${block.symbol} overlaps another variable.`)
      occupied.add(key)
    }
  }
  return { ...original, blocks: updated, ...(comments.length ? { editorComments: comments } : { editorComments: undefined }) }
}
