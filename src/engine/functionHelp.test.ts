import { describe, expect, it } from 'vitest'
import { functionHelp, mathFunctionHelp } from './functionHelp'
import { spreadsheetFunctionNames } from './spreadsheetFunctions'

describe('function help', () => {
  it('documents every supported spreadsheet function and alias exactly once', () => {
    const names = functionHelp.flatMap((entry) => entry.names)
    expect(names.sort()).toEqual([...spreadsheetFunctionNames].sort())
    expect(new Set(names).size).toBe(names.length)
    expect(functionHelp.every((entry) => entry.signature && entry.description)).toBe(true)
  })

  it('includes descriptions for additional Math.js formula functions', () => {
    const entries = mathFunctionHelp()
    expect(entries.find((entry) => entry.names.includes('gamma'))?.description).toMatch(/gamma/i)
    expect(entries.find((entry) => entry.names.includes('addScalar'))?.description).toMatch(/add/i)
    expect(entries.every((entry) => entry.signature && entry.description)).toBe(true)
  })
})
