import { open } from '@tauri-apps/plugin-dialog'
import { readTextFile } from '@tauri-apps/plugin-fs'
import { browserHandle, browserHandlePath, isTauri, type BrowserHandle } from './storageAdapter'

export interface CsvFile {
  reference: string
  name: string
  content: string
}

interface PickerWindow extends Window {
  showOpenFilePicker?: (options: object) => Promise<BrowserHandle[]>
}

const sessionFiles = new Map<string, File>()

export async function droppedCsvFile(file: File): Promise<CsvFile> {
  const reference = `session:${crypto.randomUUID()}`
  sessionFiles.set(reference, file)
  return { reference, name: file.name, content: await file.text() }
}

export async function chooseCsvFile(): Promise<CsvFile | undefined> {
  if (isTauri()) {
    const path = await open({ multiple: false, filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (typeof path !== 'string') return undefined
    return { reference: `native:${path}`, name: path.split(/[\\/]/).pop() || path, content: await readTextFile(path) }
  }
  const picker = window as PickerWindow
  if (picker.showOpenFilePicker) {
    let handle: BrowserHandle
    try {
      const handles = await picker.showOpenFilePicker({ multiple: false, types: [{ description: 'CSV file', accept: { 'text/csv': ['.csv'] } }] })
      if (!handles.length) return undefined
      handle = handles[0]
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return undefined
      throw error
    }
    const file = await handle.getFile()
    const reference = await browserHandlePath(handle)
    await browserHandle(reference, handle)
    return { reference, name: file.name, content: await file.text() }
  }
  const file = await new Promise<File | undefined>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.csv,text/csv'
    input.onchange = () => resolve(input.files?.[0])
    input.oncancel = () => resolve(undefined)
    input.click()
  })
  return file ? droppedCsvFile(file) : undefined
}

export async function readCsvReference(reference: string): Promise<string> {
  if (reference.startsWith('native:')) {
    if (!isTauri()) throw new Error('This CSV link requires the desktop application. Relink the file.')
    return readTextFile(reference.slice('native:'.length))
  }
  if (reference.startsWith('browser:')) {
    const handle = await browserHandle(reference)
    if (!handle) throw new Error('The linked CSV is unavailable. Relink the file.')
    if (await handle.queryPermission({ mode: 'read' }) !== 'granted') {
      throw new Error('Permission to read the linked CSV is needed. Relink the file.')
    }
    return (await handle.getFile()).text()
  }
  const file = sessionFiles.get(reference)
  if (!file) throw new Error('The linked CSV is no longer available. Relink the file.')
  return file.text()
}
