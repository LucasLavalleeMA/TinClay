import { math, spreadsheetFunctionNames } from './spreadsheetFunctions'

export interface FunctionHelp {
  names: string[]
  signature: string
  description: string
}

export const functionHelp: FunctionHelp[] = [
  { names: ['SUM'], signature: 'SUM(values...)', description: 'Adds all numeric values.' },
  { names: ['PRODUCT'], signature: 'PRODUCT(values...)', description: 'Multiplies all numeric values.' },
  { names: ['COUNT'], signature: 'COUNT(values...)', description: 'Counts the numeric values.' },
  { names: ['MIN'], signature: 'MIN(values...)', description: 'Returns the smallest value.' },
  { names: ['MAX'], signature: 'MAX(values...)', description: 'Returns the largest value.' },
  { names: ['AVERAGE', 'MEAN', 'AVG'], signature: 'MEAN(values...)', description: 'Returns the arithmetic mean.' },
  { names: ['MEDIAN'], signature: 'MEDIAN(values...)', description: 'Returns the middle value.' },
  { names: ['STDEV', 'STDDEV', 'STDEV.S', 'STDDEV.S'], signature: 'STDEV(values...)', description: 'Returns the sample standard deviation; requires at least two values.' },
  { names: ['STDEVP', 'STDDEVP', 'STDEV.P', 'STDDEV.P'], signature: 'STDEVP(values...)', description: 'Returns the population standard deviation.' },
  { names: ['VAR', 'VAR.S'], signature: 'VAR(values...)', description: 'Returns the sample variance; requires at least two values.' },
  { names: ['VARP', 'VAR.P'], signature: 'VARP(values...)', description: 'Returns the population variance.' },
  { names: ['ABS'], signature: 'ABS(value)', description: 'Returns the absolute value.' },
  { names: ['SQRT'], signature: 'SQRT(value)', description: 'Returns the square root.' },
  { names: ['POWER'], signature: 'POWER(value, exponent)', description: 'Raises each value to a power.' },
  { names: ['MOD'], signature: 'MOD(value, divisor)', description: 'Returns the remainder after division.' },
  { names: ['ROUND'], signature: 'ROUND(value, digits)', description: 'Rounds to the specified decimal places; digits defaults to zero.' },
  { names: ['ROUNDUP'], signature: 'ROUNDUP(value, digits)', description: 'Rounds away from zero to the specified decimal places.' },
  { names: ['ROUNDDOWN'], signature: 'ROUNDDOWN(value, digits)', description: 'Rounds toward zero to the specified decimal places.' },
  { names: ['PI'], signature: 'PI()', description: 'Returns the constant pi.' },
  { names: ['EXP'], signature: 'EXP(value)', description: 'Raises e to the given power.' },
  { names: ['LN'], signature: 'LN(value)', description: 'Returns the natural logarithm.' },
  { names: ['LOG10'], signature: 'LOG10(value)', description: 'Returns the base-10 logarithm.' },
  { names: ['SIN'], signature: 'SIN(value)', description: 'Returns the sine of an angle in radians.' },
  { names: ['COS'], signature: 'COS(value)', description: 'Returns the cosine of an angle in radians.' },
  { names: ['TAN'], signature: 'TAN(value)', description: 'Returns the tangent of an angle in radians.' },
  { names: ['ASIN'], signature: 'ASIN(value)', description: 'Returns the inverse sine in radians.' },
  { names: ['ACOS'], signature: 'ACOS(value)', description: 'Returns the inverse cosine in radians.' },
  { names: ['ATAN'], signature: 'ATAN(value)', description: 'Returns the inverse tangent in radians.' },
  { names: ['TRIM'], signature: 'TRIM(data, start, end)', description: 'Selects an inclusive range using one-based indices.' },
  { names: ['MATSUM'], signature: 'MATSUM(matrix, dimension)', description: 'Sums a matrix along a one-based dimension.' },
  { names: ['MATMEAN'], signature: 'MATMEAN(matrix, dimension)', description: 'Averages a matrix along a one-based dimension.' },
]

const undocumented: Record<string, string> = {
  addScalar: 'Adds two scalar values.',
  divideScalar: 'Divides two scalar values.',
  equalScalar: 'Compares two scalar values for equality.',
  multiplyScalar: 'Multiplies two scalar values.',
  subtractScalar: 'Subtracts two scalar values.',
  apply: 'Applies a callback along an array dimension.',
  replacer: 'Converts Math.js values for JSON serialization.',
  reviver: 'Restores Math.js values when parsing JSON.',
}

export function mathFunctionHelp(): FunctionHelp[] {
  const expression: unknown = Reflect.get(math, 'expression')
  if (!expression || typeof expression !== 'object') throw new Error('Math.js function reference is unavailable.')
  const scope: unknown = Reflect.get(expression, 'mathWithTransform')
  if (!scope || typeof scope !== 'object') throw new Error('Math.js formula functions are unavailable.')
  const aliases = new Set(spreadsheetFunctionNames.map((name) => name.toLowerCase()))
  return Object.entries(scope)
    .filter(([name, value]) => typeof value === 'function' && !aliases.has(name.toLowerCase()))
    .map(([name]) => {
      if (undocumented[name]) return { names: [name], signature: `${name}(...)`, description: undocumented[name] }
      const help: unknown = Reflect.apply(math.help, math, [name])
      if (!help || typeof help !== 'object' || typeof Reflect.get(help, 'toJSON') !== 'function') {
        throw new Error(`Math.js help is unavailable for ${name}.`)
      }
      const doc: unknown = Reflect.apply(Reflect.get(help, 'toJSON'), help, [])
      if (!doc || typeof doc !== 'object') throw new Error(`Math.js help is invalid for ${name}.`)
      const description: unknown = Reflect.get(doc, 'description')
      const syntax: unknown = Reflect.get(doc, 'syntax')
      const summary = typeof description === 'string' ? description
        : Array.isArray(description) && description.every((line) => typeof line === 'string') ? description.join(' ') : ''
      if (!summary || !Array.isArray(syntax) || typeof syntax[0] !== 'string') {
        throw new Error(`Math.js help is incomplete for ${name}.`)
      }
      return { names: [name], signature: syntax[0], description: summary }
    })
    .sort((a, b) => a.names[0].localeCompare(b.names[0]))
}
