import { Scanner } from './Scanner.tsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ScanBarcode, BookCopy, BookPlus, Check, ChevronDown, PenLine, Plus, Search } from 'lucide-react'
import { isIsbn, normalizeIsbn } from '../shared/isbn.ts'
import { labels, type Book, type SearchResult, type Status } from '../shared/model.ts'
import { api, findMatches, message, metadata, type Library } from './library.ts'
import { Cover, Popup, SearchBox, Spinner, StatusChoices } from './ui.tsx'

function useLookup(path: string, delay: number) {
  const [response, setResponse] = useState<{ path: string; data?: SearchResult[]; error?: string }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const data = await api<SearchResult[]>(path, { signal: controller.signal })
        if (!controller.signal.aborted) setResponse({ path, data })
      } catch (e) {
        if (!controller.signal.aborted) setResponse({ path, error: message(e) })
      }
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [path, delay, retry])
  return {
    ...(response?.path === path ? response : {}),
    retry: () => {
      setResponse(undefined)
      setRetry((n) => n + 1)
    },
  }
}
type ResultsProps = {
  lib: Library
  open: (b: Book) => void
  editions?: (result: SearchResult) => void
  original?: Book | SearchResult
  target?: Book
  done?: () => void
}
function Row({
  result,
  lib,
  open,
  editions,
  original,
  target,
  done,
}: { result: SearchResult } & ResultsProps) {
  const [confirm, setConfirm] = useState<Status>()
  const confirmation = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (confirm) confirmation.current?.focus()
  }, [confirm])
  const { exact, similar } = findMatches(lib.books, result)
  const edit = target ?? (original && 'id' in original ? original : null)
  const current = !!edit?.editionId && edit.editionId === result.editionId
  function save(status: Status) {
    if (similar) {
      setConfirm(status)
      return
    }
    void lib.create(result, status)
  }
  return (
    <article className="result">
      <Cover book={result} />
      <div className="result-info">
        <h3>{result.title}</h3>
        <p>{result.author || 'Unknown author'}</p>
        <small>{[result.year, result.language, result.publisher].filter(Boolean).join(' · ')}</small>
        {original && result.isbn && <small>ISBN {result.isbn}</small>}
        {editions && result.workId && result.editionCount !== 1 && (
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
        ) : exact && exact.id !== edit?.id ? (
          <button className="secondary saved" onClick={() => open(exact)}>
            <Check size={16} />
            In library <b>Open</b>
          </button>
        ) : edit ? (
          <button
            className="secondary"
            disabled={lib.busy}
            onClick={async () => {
              if (await lib.update(edit, metadata(result))) done?.()
            }}
          >
            Use edition
          </button>
        ) : (
          <div className="split">
            <button
              className="primary"
              aria-label={'Add ' + result.title + ' to Want to read'}
              title="Add to Want to read"
              onClick={() => save('want')}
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
              <StatusChoices onChoose={save} />
            </Popup>
          </div>
        )}
        {edit && result.coverId && result.coverId !== edit.coverId && (
          <button
            className="text-button"
            disabled={lib.busy}
            onClick={async () => {
              if (await lib.update(edit, { coverId: result.coverId })) done?.()
            }}
          >
            Use cover only
          </button>
        )}
      </div>
      {similar && !exact && !edit && (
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
              onClick={async () => {
                if (await lib.create(result, confirm)) setConfirm(undefined)
              }}
            >
              Save separately to {labels[confirm]}
            </button>
          )}
        </div>
      )}
    </article>
  )
}
function Results({ path, manual, ...props }: { path: string; manual?: () => void } & ResultsProps) {
  const { data, error, retry } = useLookup(path, props.original ? 0 : 380)
  const original = props.original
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
              ? 'No other editions found.'
              : 'No online results. Try a different title, author or ISBN.')}
        </p>
        {error && (
          <button className="secondary" onClick={retry}>
            Try again
          </button>
        )}
        {manual && (
          <button className="text-button" onClick={manual}>
            <PenLine size={17} />
            Add manually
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
        return <Row key={path + '-' + i + '-' + book.editionId} result={book} {...props} />
      })}
    </>
  )
}
export function SearchPanel({ manual, ...props }: ResultsProps & { manual?: (query: string) => void }) {
  const [query, setQuery] = useState(props.target?.isbn || props.target?.title || '')
  const [scanning, scan] = useState(false)
  const finish = useCallback((isbn?: string) => {
    scan(false)
    if (isbn) setQuery(isbn)
    else
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>('dialog:last-of-type input[type=search]')?.focus(),
      )
  }, [])
  const [instant, setInstant] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const q = query.trim()
  const compact = normalizeIsbn(q)
  const invalid = /^[\dX]{8,}$/.test(compact) && !isIsbn(compact)
  const path = 'search?q=' + encodeURIComponent(q)
  return (
    <>
      <div className="lookup-head">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            setInstant(q)
            const button = list.current?.querySelector<HTMLButtonElement>('.result-action button')
            if (button) button.focus()
            else e.currentTarget.querySelector('input')?.blur()
          }}
        >
          <SearchBox
            label="Search Open Library"
            focus
            value={query}
            onChange={(v) => {
              scan(false)
              setQuery(v)
              setInstant('')
              list.current?.scrollTo(0, 0)
            }}
            placeholder="Title, author or ISBN"
          />
          <button
            type="button"
            className="icon scan-button"
            aria-label="Scan ISBN"
            title="Scan ISBN"
            aria-pressed={scanning}
            onClick={() => scan(!scanning)}
          >
            <ScanBarcode size={23} />
          </button>
        </form>
        <div className="lookup-meta">
          <span>
            Search{' '}
            <a href="https://openlibrary.org/" target="_blank" rel="noreferrer">
              Open Library
            </a>
          </span>
          {manual && (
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
        ) : q.length >= 2 || instant ? (
          <Results key={path} path={path} manual={manual ? () => manual(q) : undefined} {...props} />
        ) : (
          <div className="lookup-message intro">
            {q ? <Search size={30} /> : <BookPlus size={36} />}
            <h3>{q ? 'Keep typing or press Enter' : 'Find your next book'}</h3>
            <p>Search by title or author, or paste an ISBN to find a specific edition.</p>
          </div>
        )}
      </div>
    </>
  )
}
export function Editions(props: ResultsProps & { original: Book | SearchResult }) {
  return (
    <div className="scroll results">
      <p className="edition-intro">
        {props.original.title} · Open Library.{' '}
        {'id' in props.original
          ? 'Choosing an edition replaces details and keeps your status and rating.'
          : 'Search by ISBN if your edition is missing.'}
      </p>
      <Results path={'editions/' + props.original.workId} {...props} />
    </div>
  )
}
