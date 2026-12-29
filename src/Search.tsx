import { useCallback, useEffect, useRef, useState } from 'react'
import { ScanBarcode, BookCopy, BookPlus, Check, ChevronDown, PenLine, Plus } from 'lucide-react'
import { isIsbn, normalizeIsbn } from '../shared/isbn.ts'
import { labels, type Book, type Metadata, type SearchResult, type Status } from '../shared/model.ts'
import { api, findMatches, message, metadata, type Library } from './library.ts'
import { Cover, Popup, SearchBox, Spinner, StatusChoices } from './ui.tsx'
import { Scanner } from './Scanner.tsx'

type ResultsProps = {
  lib: Library
  open: (b: Book) => void
  editions?: (result: SearchResult) => void
  target?: Book
  done: () => void
}

function Row({ result, lib, open, editions, target, done }: { result: SearchResult } & ResultsProps) {
  const [confirm, setConfirm] = useState<Status>()
  const confirmation = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (confirm) confirmation.current?.focus()
  }, [confirm])
  const { exact, similar } = findMatches(lib.books, result)
  const current = !!target?.editionId && target.editionId === result.editionId
  const workOnly = !result.editionId && !result.isbn
  const browse = result.workId && editions && (workOnly || result.editionCount > 1)
  function choose(status: Status) {
    if (similar) setConfirm(status)
    else void add(status)
  }
  async function add(status: Status) {
    if (await lib.create(result, status)) done()
  }
  return (
    <article className="result">
      <Cover book={result} />
      <div className="result-info">
        <h3>{result.title}</h3>
        <p>{result.author || 'Unknown author'}</p>
        <small>{[result.year, result.language, result.publisher].filter(Boolean).join(' · ')}</small>
        {result.isbn && <small>ISBN {result.isbn}</small>}
        {workOnly && <small>No specific edition</small>}
        {browse && !(target && workOnly) && (
          <button className="text-button" onClick={() => editions(result)}>
            <BookCopy size={15} />
            Other editions
          </button>
        )}
      </div>
      <div className="result-action">
        {current ? (
          <span>
            <Check size={16} /> Current edition
          </span>
        ) : exact && exact.id !== target?.id ? (
          <button className="secondary saved" onClick={() => open(exact)}>
            <Check size={16} />
            In library <b>Open</b>
          </button>
        ) : target ? (
          workOnly ? (
            browse && (
              <button className="secondary" onClick={() => editions(result)}>
                Choose edition
              </button>
            )
          ) : (
            <button
              className="secondary"
              disabled={lib.busy}
              onClick={async () => {
                if (await lib.update(target, metadata(result))) done()
              }}
            >
              Use edition
            </button>
          )
        ) : (
          <div className="split">
            <button
              className="primary"
              aria-label={'Add ' + result.title + ' to Want to read'}
              title="Add to Want to read"
              onClick={() => choose('want')}
              disabled={lib.busy}
            >
              <Plus />
              Want to read
            </button>
            <Popup
              label={'Choose status for ' + result.title}
              trigger={<ChevronDown size={18} />}
              className="primary"
              disabled={lib.busy}
            >
              <StatusChoices onChoose={choose} />
            </Popup>
          </div>
        )}
      </div>
      {similar && !exact && !target && (
        <div className="similar">
          <span>
            Possible match ·{' '}
            <button className="text-button" onClick={() => open(similar)}>
              Open {similar.title}
            </button>
          </span>
          {confirm && (
            <button
              ref={confirmation}
              disabled={lib.busy}
              className="secondary"
              onClick={() => void add(confirm)}
            >
              Save separately to {labels[confirm]}
            </button>
          )}
        </div>
      )}
    </article>
  )
}

// Each path gets its own Results instance. Discard its fetch when the reader moves on.
function Results({ path, original, ...props }: { path: string; original?: Metadata } & ResultsProps) {
  const [data, setData] = useState<SearchResult[]>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    api<SearchResult[]>(path, { signal }).then(
      ({ data }) => {
        if (!signal.aborted) setData(data)
      },
      (e) => {
        if (!signal.aborted) setError(message(e))
      },
    )
    return () => controller.abort()
  }, [path, retry])
  if (!data && !error)
    return (
      <div className="lookup-message" role="status">
        <Spinner />
        Searching Open Library…
      </div>
    )
  if (error || !data?.length)
    return (
      <div className="lookup-message">
        <p role={error ? 'alert' : 'status'}>
          {error ||
            (original
              ? 'No other editions found. Try searching by ISBN.'
              : 'No online results. Try a different title, author or ISBN.')}
        </p>
        {error && (
          <button
            className="secondary"
            onClick={() => {
              setError('')
              setRetry((n) => n + 1)
            }}
          >
            Try again
          </button>
        )}
      </div>
    )
  return (
    <>
      {props.target && (
        <p className="save-hint">
          Choosing an edition replaces the details and cover. Your status and rating stay the same.
        </p>
      )}
      {data.map((item, i) => {
        const book = { ...item, author: item.author || original?.author || '' }
        return <Row key={i} result={book} {...props} />
      })}
    </>
  )
}
export function SearchPanel({ manual, ...props }: ResultsProps & { manual: (query: string) => void }) {
  const { target } = props
  const [query, setQuery] = useState(target?.workId ? '' : target?.isbn || target?.title || '')
  const [submitted, setSubmitted] = useState(!!query)
  const [scanning, scan] = useState(false)
  const finish = useCallback((isbn?: string) => {
    scan(false)
    if (isbn) setQuery(isbn)
    else
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>('dialog:last-of-type input[type=search]')?.focus(),
      )
  }, [])
  const q = query.trim()
  const isbn = isIsbn(q)
  const invalid = /^[\dX]{8,}$/.test(normalizeIsbn(q)) && !isbn
  const original = !q && target?.workId ? target : undefined
  const path = original ? 'editions/' + original.workId : 'search?q=' + encodeURIComponent(q)
  const list = useRef<HTMLDivElement>(null)
  return (
    <>
      <div className="lookup-head">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            scan(false)
            setSubmitted(true)
            e.currentTarget.querySelector('input')?.blur()
          }}
        >
          <SearchBox
            label="Search Open Library"
            focus={!original}
            value={query}
            onChange={(v) => {
              scan(false)
              setQuery(v)
              setSubmitted(false)
              list.current?.scrollTo(0, 0)
            }}
            placeholder="Title, author or ISBN"
          />
          <button className="primary" type="submit" disabled={!q || invalid || q.length > 256}>
            Search
          </button>
        </form>
        <div className="lookup-meta">
          <button
            type="button"
            className="text-button"
            aria-pressed={scanning}
            onClick={() => scan(!scanning)}
          >
            <ScanBarcode size={19} />
            Scan ISBN
          </button>
          {!target && (
            <button
              className="text-button"
              onClick={() => {
                scan(false)
                manual(q)
              }}
            >
              <PenLine size={16} />
              Add manually
            </button>
          )}
        </div>
      </div>
      <div ref={list} className="scroll results">
        {scanning ? (
          <Scanner finish={finish} />
        ) : invalid ? (
          <div className="lookup-message" role="alert">
            Check the ISBN. Enter all 10 or 13 digits, including a final X if present.
          </div>
        ) : q.length > 256 ? (
          <div className="lookup-message">Search with up to 256 characters.</div>
        ) : original || isbn || submitted ? (
          <Results key={path} path={path} original={original} {...props} />
        ) : (
          <div className="lookup-message intro">
            <BookPlus size={36} />
            <h3>Search Open Library</h3>
            <p>Search by title or author, or paste an ISBN to find a specific edition.</p>
          </div>
        )}
      </div>
    </>
  )
}
export function Editions({ original, ...props }: ResultsProps & { original: SearchResult }) {
  return (
    <div className="scroll results">
      <p className="edition-intro">
        {original.title} · Open Library. Go back to search by ISBN if your edition is missing.
      </p>
      <Results path={'editions/' + original.workId} original={original} {...props} />
    </div>
  )
}
