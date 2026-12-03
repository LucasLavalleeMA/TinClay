import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Workspace } from '../types/workspace'
import { relinkScriptImport, scriptToWorkspace, workspaceToScript } from '../engine/workspaceScript'
import { chooseCsvFile, readCsvReference } from '../engine/csvSource'

interface Props {
  workspace: Workspace
  getWorkspace: () => Workspace
  onApply: (workspace: Workspace) => void
  onDraftChange: (dirty: boolean) => void
  onClose: () => void
  selectedSymbol?: string
  onLinkCsv: (symbol: string, column: number) => Promise<void>
  commitRef: React.MutableRefObject<(() => Promise<boolean>) | undefined>
}

export function WorkspaceEditor({ workspace, getWorkspace, onApply, onDraftChange, onClose, selectedSymbol, onLinkCsv, commitRef }: Props) {
  const [text, setText] = useState(() => workspaceToScript(workspace))
  const [message, setMessage] = useState('')
  const [csvColumn, setCsvColumn] = useState(1)
  const [scriptSymbol, setScriptSymbol] = useState('')
  const textarea = useRef<HTMLTextAreaElement>(null)
  const selection = useRef<[number, number]>()
  const latest = useRef(workspace)
  const baseline = useRef(JSON.stringify(workspace))
  const pending = useRef(false)
  const revision = useRef(0)
  const textRef = useRef(text)
  const callbacks = useRef({ getWorkspace, onApply, onDraftChange })
  const serialized = JSON.stringify(workspace)
  useEffect(() => { callbacks.current = { getWorkspace, onApply, onDraftChange }; latest.current = workspace }, [workspace, getWorkspace, onApply, onDraftChange])
  useEffect(() => () => { revision.current += 1 }, [])
  useLayoutEffect(() => {
    if (selection.current && document.activeElement === textarea.current) {
      textarea.current?.setSelectionRange(...selection.current)
    }
    selection.current = undefined
  }, [text])

  const commit = async (refresh = false): Promise<boolean> => {
    if (!pending.current && !refresh) return true
    if (JSON.stringify(callbacks.current.getWorkspace()) !== baseline.current) {
      setMessage('The grid changed while the editor had unapplied edits. Reload from the grid or copy your edits before continuing.')
      return false
    }
    const currentRevision = revision.current
    try {
      const previous = baseline.current
      const next = await scriptToWorkspace(refresh ? workspaceToScript(callbacks.current.getWorkspace()) : textRef.current, readCsvReference)
      if (currentRevision !== revision.current) return false
      if (baseline.current !== previous || JSON.stringify(callbacks.current.getWorkspace()) !== previous) {
        setMessage('The grid changed while the editor had unapplied edits. Reload from the grid or copy your edits before continuing.')
        return false
      }
      if (JSON.stringify(next) !== previous) callbacks.current.onApply(next)
      const applied = callbacks.current.getWorkspace()
      baseline.current = JSON.stringify(applied)
      pending.current = false
      callbacks.current.onDraftChange(false)
      const generated = workspaceToScript(applied)
      const metadata = generated.split('\n').find((line) => line.startsWith('%@tinclay-workspace '))!
      const originalText = textRef.current
      const match = /^%@tinclay-workspace .*$/m.exec(originalText)
      const start = match?.index ?? 0
      const end = match ? start + match[0].length : 0
      const replacement = match ? metadata : `${metadata}\n`
      const updated = `${originalText.slice(0, start)}${replacement}${originalText.slice(end)}`
      if (textarea.current && document.activeElement === textarea.current && updated !== originalText) {
        const adjust = (position: number) => position <= start ? position : position >= end ? position + replacement.length - (end - start) : start + replacement.length
        selection.current = [adjust(textarea.current.selectionStart), adjust(textarea.current.selectionEnd)]
      }
      textRef.current = updated
      setText(updated)
      setMessage('Synchronized')
      return true
    } catch (error) {
      if (currentRevision === revision.current) setMessage(error instanceof Error ? error.message : 'Could not apply the editor text.')
      return false
    }
  }
  useEffect(() => {
    commitRef.current = () => commit()
    return () => { commitRef.current = undefined }
  })

  useEffect(() => {
    if (serialized === baseline.current) return
    if (pending.current) {
      setMessage('The grid changed while the editor had unapplied edits. Reload from the grid or copy your edits before continuing.')
      return
    }
    baseline.current = serialized
    const updated = workspaceToScript(workspace)
    textRef.current = updated
    setText(updated)
    setMessage('Updated from grid')
  }, [serialized, workspace])

  useEffect(() => {
    if (!pending.current) return
    const timer = window.setTimeout(() => { void commit() }, 600)
    return () => window.clearTimeout(timer)
  // The timer is restarted only when the editor text changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const reload = () => {
    revision.current += 1
    latest.current = callbacks.current.getWorkspace()
    baseline.current = JSON.stringify(latest.current)
    pending.current = false
    onDraftChange(false)
    const updated = workspaceToScript(latest.current)
    textRef.current = updated
    setText(updated)
    setMessage('Reloaded from grid')
  }

  return <section className="workspace-editor" aria-label="Workspace editor">
    <header>
      <strong>Workspace editor</strong>
      <button type="button" onClick={() => { void commit() }}>Apply</button>
      <button type="button" onClick={() => {
        if (pending.current) { setMessage('Apply or reload editor changes before refreshing CSV links.'); return }
        void commit(true)
      }}>Refresh CSV links</button>
      <button type="button" onClick={reload}>Reload from grid</button>
      <button type="button" aria-label="Close workspace editor" onClick={() => { void commit().then((applied) => { if (applied) onClose() }) }}>×</button>
    </header>
    <p>Assignments update the grid. Lines beginning with % are comments; the metadata line preserves layout and formatting.</p>
    <div className="workspace-editor-import">
      <label>CSV column <input type="number" min="1" step="1" value={csvColumn} onChange={(event) => setCsvColumn(Number(event.target.value))} /></label>
      <button type="button" disabled={!selectedSymbol} onClick={() => {
        if (pending.current) { setMessage('Apply or reload editor changes before linking a CSV file.'); return }
        if (!Number.isSafeInteger(csvColumn) || csvColumn < 1) { setMessage('Enter a positive CSV column number.'); return }
        if (selectedSymbol) void onLinkCsv(selectedSymbol, csvColumn - 1)
      }}>Link selected variable to CSV</button>
    </div>
    <div className="workspace-editor-import">
      <label>Script variable <input value={scriptSymbol} onChange={(event) => setScriptSymbol(event.target.value)} /></label>
      <button type="button" onClick={() => {
        if (!Number.isSafeInteger(csvColumn) || csvColumn < 1) { setMessage('Enter a positive CSV column number.'); return }
        void (async () => {
          try {
            const file = await chooseCsvFile()
            if (!file) return
            const updated = relinkScriptImport(textRef.current, scriptSymbol, { reference: file.reference, name: file.name, column: csvColumn - 1 })
            revision.current += 1
            pending.current = true
            callbacks.current.onDraftChange(true)
            textRef.current = updated
            setText(updated)
            setMessage('CSV link updated; applying script')
          } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not relink the CSV file.') }
        })()
      }}>Relink script variable</button>
    </div>
    <textarea
      ref={textarea}
      aria-label="Workspace script"
      spellCheck={false}
      value={text}
      onChange={(event) => {
        pending.current = true
        revision.current += 1
        onDraftChange(true)
        setMessage('Editing')
        textRef.current = event.target.value
        setText(event.target.value)
      }}
    />
    <div className="workspace-editor-status" role="status">{message}</div>
  </section>
}
