import { useState } from 'react'
import { Download, Upload } from 'lucide-react'
import type { ImportReport } from '../shared/model.ts'
import { message, type Library } from './library.ts'
import { Spinner } from './ui.tsx'

export function Settings({ lib }: { lib: Library }) {
  const [file, setFile] = useState<File>()
  const [report, setReport] = useState<ImportReport>()
  const [error, setError] = useState('')
  const { busy } = lib
  async function run() {
    if (!file || busy) return
    setReport(undefined)
    setError('')
    try {
      setReport(await lib.importBooks(file))
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <div className="scroll settings">
      <h3>Export library</h3>
      <p>Download all books, statuses, ratings and edition details as JSON. Covers are linked by ID.</p>
      <a className="secondary" download href="/api/export">
        <Download />
        Export JSON
      </a>
      <hr />
      <h3>Import library</h3>
      <p>
        Choose a Bookshelf JSON export. Existing books stay unchanged. Duplicates and conflicts are
        skipped.
      </p>
      <input
        type="file"
        accept=".json,application/json"
        aria-label="Bookshelf export"
        disabled={busy}
        onChange={(e) => {
          setFile(e.target.files?.[0])
          setReport(undefined)
          setError('')
        }}
      />
      {file && (
        <button disabled={busy} className="primary" onClick={run}>
          {busy ? <Spinner /> : <Upload />}Import books
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <p role="status">
          {report.imported} imported · {report.duplicates} duplicates · {report.conflicts} conflicts
        </p>
      )}
    </div>
  )
}
