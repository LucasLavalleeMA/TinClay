import { useState } from 'react'
import { functionHelp, type FunctionHelp as FunctionHelpEntry } from '../engine/functionHelp'

export function FunctionHelp({ additional, onClose }: { additional: FunctionHelpEntry[]; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const matches = (entry: typeof functionHelp[number]) =>
    [...entry.names, entry.description].some((value) => value.toLowerCase().includes(search))
  const results = functionHelp.filter(matches)
  const mathResults = additional.filter(matches)

  return <div className="document-dialog-backdrop" onKeyDown={(event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() }
  }}>
    <section className="function-help" role="dialog" aria-modal="true" aria-labelledby="function-help-title">
      <header><h2 id="function-help-title">Formula functions</h2><button type="button" aria-label="Close function help" onClick={onClose}>×</button></header>
      <p>Enter formulas with <code>=</code>. Spreadsheet function names are case-insensitive; other Math.js names use the case shown. Aggregates combine numeric values from all arguments.</p>
      <label>Search functions <input autoFocus type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <div className="function-help-list">
        {results.length + mathResults.length ? [...results, ...mathResults].map((entry) => <div key={entry.names[0]}>
          <strong><code>={entry.signature}</code></strong>
          {entry.names.length > 1 && <small>Aliases: {entry.names.join(', ')}</small>}
          <p>{entry.description}</p>
        </div>) : <p>No functions match your search.</p>}
      </div>
      <p>Some Math.js functions return types that cannot be displayed as worksheet values.</p>
    </section>
  </div>
}
