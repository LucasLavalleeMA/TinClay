import { describe, expect, it } from 'vitest'
import { evaluateFormula } from './evaluator'
import { importCsv, exportCsv } from './ioAdapter'
import { makePlotFigure } from './plots'
import { createBlock, createDefaultWorkspace } from './workspace'
import { parseWorkspace } from './storageAdapter'

describe('string data and categorical plots', () => {
  it('evaluates and persists scalar, vector, and matrix strings', () => {
    const workspace = createDefaultWorkspace()
    workspace.blocks.Label = createBlock({
      displayName: 'Label', symbol: 'Label', mode: 'root', anchor: { row: 20, col: 0 }, data: [['north']],
    })
    expect(evaluateFormula('"hello"', workspace.blocks)).toEqual({
      data: [['hello']], shape: { type: 'scalar' },
    })
    expect(evaluateFormula('Label', workspace.blocks).data).toEqual([['north']])
    expect(evaluateFormula('["north", "south", "west"]', workspace.blocks)).toMatchObject({
      data: [['north'], ['south'], ['west']], shape: { type: 'vector', orientation: 'col', length: 3 },
    })
    expect(evaluateFormula('["north", "south"; "east", "west"]', workspace.blocks)).toMatchObject({
      data: [['north', 'south'], ['east', 'west']], shape: { type: 'matrix', rows: 2, cols: 2 },
    })
    const stringRow = createBlock({
      displayName: 'String row', symbol: 'StringRow', mode: 'root', anchor: { row: 21, col: 0 },
      data: [['north', 'south']],
    })
    stringRow.shape = { type: 'vector', length: 2, orientation: 'row' }
    workspace.blocks.StringRow = stringRow
    expect(evaluateFormula('StringRow', workspace.blocks).data).toEqual([['north', 'south']])

    const numericRow = createBlock({
      displayName: 'Numeric row', symbol: 'NumericRow', mode: 'root', anchor: { row: 22, col: 0 },
      data: [[2, 3, 5]],
    })
    numericRow.shape = { type: 'vector', length: 3, orientation: 'row' }
    workspace.blocks.NumericRow = numericRow
    expect(evaluateFormula('NumericRow', workspace.blocks).data).toEqual([[2, 3, 5]])
    expect(() => evaluateFormula('SUM(Label)', workspace.blocks)).toThrow(/finite numeric values/)

    const loaded = parseWorkspace(JSON.stringify(workspace))
    expect(loaded.blocks.Label.data).toEqual([['north']])
  })

  it('imports and exports string CSV columns alongside numeric columns', () => {
    const imported = importCsv('Region,Count,Notes\nNorth,2,fast\nSouth,3,slow', { row: 0, col: 0 })
    expect(imported.map((block) => block.symbol)).toEqual(['Region', 'Count', 'Notes'])
    expect(imported.map((block) => block.data)).toEqual([
      [['North'], ['South']], [[2], [3]], [['fast'], ['slow']],
    ])
    expect(exportCsv(imported).replace(/\r/g, '')).toBe('Region,Count,Notes\nNorth,2,fast\nSouth,3,slow')
  })

  it('renders categorical X values, category counts, and multiple numeric series', () => {
    const workspace = createDefaultWorkspace()
    const plot = workspace.plots[0]
    workspace.blocks.Region = createBlock({
      displayName: 'Region', symbol: 'Region', mode: 'root', anchor: { row: 20, col: 0 },
      data: [['North'], ['South'], ['West'], ['East'], ['North']],
    })

    plot.settings = { type: 'bar' }
    plot.xSymbol = 'Region'
    let figure = makePlotFigure(plot, workspace.blocks, false)
    expect(figure.data[0]).toMatchObject({
      type: 'bar', x: ['North', 'South', 'West', 'East', 'North'], y: [150, 600, 1350, 2400, 3750],
    })
    expect(figure.layout.xaxis?.type).toBe('category')

    plot.xSymbol = ''
    plot.ySymbol = 'Region'
    figure = makePlotFigure(plot, workspace.blocks, false)
    expect(figure.data[0]).toMatchObject({
      type: 'bar', x: ['North', 'South', 'West', 'East'], y: [2, 1, 1, 1],
    })
    expect(figure.layout.yaxis?.title).toMatchObject({ text: 'Count' })

    plot.ySymbol = 'KE'
    plot.xSymbol = 'v'
    plot.series = [{ id: 's1', ySymbol: 'Trials', label: 'Trials', color: '#123456' }]
    figure = makePlotFigure(plot, workspace.blocks, false)
    expect(figure.data).toHaveLength(2)
    expect(figure.data[1]).toMatchObject({
      name: 'Trials', x: [10, 20, 30, 40, 50], y: [1, 2, 3, 4, 5],
    })
  })

  it('plots multiple categorical frequency series on a shared axis in either orientation', () => {
    const workspace = createDefaultWorkspace()
    workspace.blocks.First = createBlock({
      displayName: 'First', symbol: 'First', mode: 'root', anchor: { row: 20, col: 0 },
      data: [['North'], ['South'], ['North']],
    })
    workspace.blocks.Second = createBlock({
      displayName: 'Second', symbol: 'Second', mode: 'root', anchor: { row: 20, col: 1 },
      data: [['South'], ['West'], ['West'], ['West']],
    })
    const plot = workspace.plots[0]
    plot.ySymbol = 'First'
    plot.series = [{ id: 's1', ySymbol: 'Second', label: 'Second sample', color: '#123456' }]
    plot.settings = { type: 'bar', showLegend: true, barMode: 'group', lineColor: '#abcdef' }
    let figure = makePlotFigure(plot, workspace.blocks, false)
    expect(figure.data).toHaveLength(2)
    expect(figure.data[0]).toMatchObject({ x: ['North', 'South'], y: [2, 1], name: 'First', marker: { color: '#abcdef' } })
    expect(figure.data[1]).toMatchObject({ x: ['South', 'West'], y: [1, 3], name: 'Second sample', marker: { color: '#123456' } })
    expect(figure.layout).toMatchObject({ xaxis: { type: 'category' }, showlegend: true, barmode: 'group' })

    plot.settings.barOrientation = 'h'
    figure = makePlotFigure(plot, workspace.blocks, false)
    expect(figure.data[0]).toMatchObject({ x: [2, 1], y: ['North', 'South'], orientation: 'h' })
    expect(figure.data[1]).toMatchObject({ x: [1, 3], y: ['South', 'West'], orientation: 'h' })
    expect(figure.layout.yaxis?.type).toBe('category')

    plot.series[0].ySymbol = 'Trials'
    expect(() => makePlotFigure(plot, workspace.blocks, false)).toThrow(/cannot mix string and numeric Y series/)
    plot.series[0].ySymbol = 'Missing'
    expect(() => makePlotFigure(plot, workspace.blocks, false)).toThrow(/Variable "Missing" is missing/)
  })
})
