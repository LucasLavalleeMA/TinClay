import { describe, expect, it } from 'vitest'
import { createBlock, createDefaultWorkspace } from './workspace'
import { relinkScriptImport, workspaceToScript, scriptToWorkspace } from './workspaceScript'
import { importCsv } from './ioAdapter'
import { inferShape } from './shapes'
import { recalculateWorkspace } from './dag'

describe('workspace scripts', () => {
  it('round-trips layout, formatting, plots, formulas, and comments', async () => {
    const workspace = createDefaultWorkspace()
    workspace.cellFormats = { '1,1': { bold: true, alignment: 'center' } }
    workspace.columnWidths = { '2': 200 }
    workspace.editorComments = ['% A note about this worksheet']
    const restored = await scriptToWorkspace(workspaceToScript(workspace))
    expect(JSON.parse(JSON.stringify(restored))).toEqual(JSON.parse(JSON.stringify(workspace)))
  })

  it('updates assignments and retains comments without executing code', async () => {
    const workspace = createDefaultWorkspace()
    const script = workspaceToScript(workspace).replace('m = 3;', 'm = 4; % changed')
    const updated = await scriptToWorkspace(script)
    expect(updated.blocks.m.data).toEqual([[4]])
    expect(updated.blocks.KE.data[0][0]).toBe(200)
    expect(updated.editorComments).toContain('% changed')
    expect(updated.plots).toEqual(workspace.plots)
  })

  it('rejects invalid and overlapping assignments without applying a partial workspace', async () => {
    await expect(scriptToWorkspace('x = 1;\nx = 2;')).rejects.toThrow(/duplicate variable/)
    await expect(scriptToWorkspace('x = ;')).rejects.toThrow(/expected|invalid/i)
  })

  it('preserves string matrices, missing values, and formulas containing modulo', async () => {
    const workspace = createDefaultWorkspace()
    workspace.blocks.Text = createBlock({
      displayName: 'Text', symbol: 'Text', mode: 'root', anchor: { row: 20, col: 0 },
      data: [['north', '50%'], ['south', '']],
    })
    workspace.blocks.Text.emptyCells = [[1, 1]]
    workspace.blocks.Rem = createBlock({
      displayName: 'Rem', symbol: 'Rem', mode: 'derived', formula: '5 % 2', anchor: { row: 20, col: 4 },
    })
    expect(JSON.parse(JSON.stringify(await scriptToWorkspace(workspaceToScript(workspace)))).blocks.Text)
      .toEqual(JSON.parse(JSON.stringify(workspace.blocks.Text)))
    expect((await scriptToWorkspace(workspaceToScript(workspace))).blocks.Rem.formula).toBe('5 % 2')
  })

  it('links imported CSV columns without embedding their original values', async () => {
    const csv = 'Region\nNorth\nSouth'
    const imported = importCsv(csv, { row: 20, col: 0 }, [], { reference: 'session:example', name: 'regions.csv' })[0]
    const workspace = createDefaultWorkspace()
    workspace.blocks[imported.symbol] = imported
    const script = workspaceToScript(workspace)
    expect(script).toContain('importcolumn("session:example", 1, "regions.csv")')
    expect(script).not.toContain('North')
    expect(script).not.toContain('South')
    const restored = await scriptToWorkspace(script, async () => csv)
    expect(restored.blocks.Region.data).toEqual([['North'], ['South']])
    const changed = await scriptToWorkspace(script, async () => 'Region\nEast\nWest')
    expect(changed.blocks.Region.data).toEqual([['East'], ['West']])
    await expect(scriptToWorkspace(script)).rejects.toThrow(/Relink/)
  })

  it('updates linked rows while retaining edits and missing cells', async () => {
    const block = importCsv('Value\n1\n\n3', { row: 20, col: 0 }, [], { reference: 'session:one', name: 'data.csv' })[0]
    block.data[0][0] = 9
    const workspace = createDefaultWorkspace()
    workspace.blocks.Value = block
    const script = workspaceToScript(workspace)
    const restored = await scriptToWorkspace(script, async () => 'Value\n4\n5\n6\n7')
    expect(restored.blocks.Value.data).toEqual([[9], [5], [6], [7]])
    expect(restored.blocks.Value.emptyCells).toBeUndefined()
    const shrunk = await scriptToWorkspace(script, async () => 'Value\n4')
    expect(shrunk.blocks.Value.data).toEqual([[9]])
  })

  it('preserves expanded matrices and explicit missing edits when refreshing links', async () => {
    const block = importCsv('Value\n1\n2', { row: 20, col: 0 }, [], { reference: 'session:one', name: 'data.csv' })[0]
    block.data = [[1, 10], [0, 20], [30, 40]]
    block.shape = inferShape(block.data)
    block.emptyCells = [[1, 0]]
    const workspace = createDefaultWorkspace()
    workspace.blocks.Value = block
    const script = workspaceToScript(workspace)
    const restored = await scriptToWorkspace(script, async () => 'Value\n8')
    expect(restored.blocks.Value.data).toEqual([[8, 10], [0, 20], [30, 40]])
    expect(restored.blocks.Value.emptyCells).toEqual([[1, 0]])
    expect(restored.blocks.Value.shape).toEqual(block.shape)
  })

  it('rejects invalid CSV metadata and does not serialize stale import sources on derived variables', async () => {
    const block = importCsv('Value\nsecret', { row: 20, col: 0 }, [], { reference: 'session:one', name: 'data.csv' })[0]
    block.mode = 'derived'
    block.formula = 'm * 2'
    block.data = [[6]]
    const workspace = createDefaultWorkspace()
    workspace.blocks.Value = block
    expect(workspaceToScript(workspace)).not.toContain('secret')
    const script = workspaceToScript({ ...workspace, blocks: { Value: { ...block, mode: 'root' } } })
    await expect(scriptToWorkspace(script.replace('"sourceRows":1', '"sourceRows":-1'))).rejects.toThrow(/Invalid CSV metadata/)
  })

  it('relinks a copied script without losing CSV overrides', async () => {
    const block = importCsv('Value\n1\n2', { row: 20, col: 0 }, [], { reference: 'session:old', name: 'old.csv' })[0]
    block.data[1][0] = 9
    const workspace = createDefaultWorkspace()
    workspace.blocks.Value = block
    const script = relinkScriptImport(workspaceToScript(workspace), 'Value', { reference: 'session:new', name: 'new.csv', column: 0 })
    expect(script).toContain('importcolumn("session:new", 1, "new.csv")')
    const restored = await scriptToWorkspace(script, async (reference) => {
      expect(reference).toBe('session:new')
      return 'Value\n3\n4'
    })
    expect(restored.blocks.Value.data).toEqual([[3], [9]])
    expect(() => relinkScriptImport(script, 'm', { reference: 'x', name: 'x.csv', column: 0 })).toThrow(/not an importcolumn/)
  })

  it('does not embed imported values in dependent formula caches', async () => {
    const block = importCsv('Value\n41239\n83491', { row: 20, col: 0 }, [], { reference: 'session:one', name: 'data.csv' })[0]
    const workspace = createDefaultWorkspace()
    workspace.blocks.Value = block
    workspace.blocks.Copy = createBlock({ displayName: 'Copy', symbol: 'Copy', mode: 'derived', formula: 'Value', anchor: { row: 20, col: 3 } })
    workspace.blocks = recalculateWorkspace(workspace.blocks)
    const script = workspaceToScript(workspace)
    expect(script).not.toContain('41239')
    expect(script).not.toContain('83491')
    expect((await scriptToWorkspace(script, async () => 'Value\n41239\n83491')).blocks.Copy.data).toEqual([[41239], [83491]])
  })
})
