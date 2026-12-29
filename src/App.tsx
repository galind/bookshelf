import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Plus, SearchX, Settings2, Star } from 'lucide-react'
import { labels, type Book, type SearchResult } from '../shared/model.ts'
import { useLibrary, visibleBooks, type Filter, type Library } from './library.ts'
import { Cover, Popup, SearchBox, Sheet, Spinner, StatusPicker, Toast, statusIcons } from './ui.tsx'
import { ConfirmRemove, Detail, Editor } from './Book.tsx'
import { Editions, SearchPanel } from './Search.tsx'
import { Settings } from './Settings.tsx'
import empty from './empty.webp'

type Panel =
  | { kind: 'settings' }
  | { kind: 'search'; target?: Book }
  | { kind: 'manual'; query: string }
  | { kind: 'detail' | 'edit'; id: string }
  | { kind: 'delete'; book: Book }
  | { kind: 'editions'; original: SearchResult; target?: Book }
const titles = {
  search: 'Add book',
  settings: 'Library settings',
  manual: 'Add manually',
  detail: 'Book details',
  edit: 'Edit details',
  delete: 'Remove book?',
  editions: 'Other editions',
}
const filters = ['all', 'reading', 'want', 'finished', 'dnf'] as const
const filterNames = { ...labels, all: 'All books' }
function Shelf({
  lib,
  open,
  add,
  dismiss,
}: {
  lib: Library
  open: (b: Book) => void
  add: () => void
  dismiss?: () => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [limit, setLimit] = useState(60)
  const more = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const button = more.current
    if (!button) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit((n) => n + 60)
      },
      { rootMargin: '500px' },
    )
    observer.observe(button)
    return () => observer.disconnect()
  }, [lib.books, query, filter, limit])
  const books = useMemo(() => visibleBooks(lib.books, filter, query), [lib.books, filter, query])
  const counts = useMemo(() => {
    const c = { all: lib.books.length, want: 0, reading: 0, finished: 0, dnf: 0 }
    lib.books.forEach((b) => c[b.status]++)
    return c
  }, [lib.books])
  const FilterIcon = statusIcons[filter]
  const hasBooks = lib.books.length > 0
  const notice = lib.notice
  const hidden = !!notice?.addedId && !books.some((b) => b.id === notice.addedId)
  const choices = filters.map((s) => {
    const Icon = statusIcons[s]
    return (
      <button key={s} aria-pressed={s === filter} onClick={() => setFilter(s)}>
        <Icon size={17} />
        {filterNames[s]}
        <small>{counts[s]}</small>
      </button>
    )
  })
  return (
    <main className="wrap">
      <div className="toolbar">
        <h1>
          My <em>Library</em>
        </h1>
        {hasBooks && (
          <SearchBox
            label="Search library"
            placeholder="Search library"
            value={query}
            onChange={setQuery}
            shortcut
          />
        )}
      </div>
      {hasBooks && (
        <div className="filterbar">
          <nav aria-label="Filter library" className="tabs">
            {choices}
          </nav>
          <Popup
            label={'Filter by status, ' + filterNames[filter] + ' ' + counts[filter]}
            className="mobile-filter"
            trigger={
              <>
                <FilterIcon size={18} />
                {filterNames[filter]} <small>{counts[filter]}</small>
                <ChevronDown size={16} />
              </>
            }
          >
            {choices}
          </Popup>
        </div>
      )}
      {lib.loadError && (
        <div role="alert" className="load-error">
          {lib.loadError}{' '}
          <button className="secondary" onClick={lib.reload}>
            Retry
          </button>
        </div>
      )}
      {lib.loading ? (
        <div className="empty" role="status">
          <Spinner /> Loading library…
        </div>
      ) : !hasBooks && !lib.loadError ? (
        <div className="empty">
          <img src={empty} alt="" />
          <h2>Your shelf is empty</h2>
          <p>Start with a book you’re reading, one you’ve loved, or one you’d like to read.</p>
          <button className="primary" onClick={add}>
            <Plus />
            Add your first book
          </button>
        </div>
      ) : hasBooks && !books.length ? (
        <div className="empty compact" role="status">
          <SearchX size={35} />
          <h2>{query ? 'No matching books' : 'No books here yet'}</h2>
          <p>
            {query
              ? 'Try a different title, author or ISBN.'
              : 'Books marked “' + filterNames[filter] + '” will appear here.'}
          </p>
          <button
            className="secondary"
            onClick={() => {
              setFilter('all')
              setQuery('')
            }}
          >
            Show all books
          </button>
        </div>
      ) : (
        <ul className="books grid">
          {books.slice(0, limit).map((b) => (
            <li key={b.id}>
              <button className="book" onClick={() => open(b)}>
                <span className="sr-only">Open </span>
                <Cover book={b} />
                <span className="description">
                  <strong>{b.title}</strong> <span>{b.author || 'Unknown author'}</span>
                </span>
              </button>
              <div className="book-meta">
                <StatusPicker
                  label={'Change status of ' + b.title}
                  value={b.status}
                  onChoose={(status) => void lib.update(b, { status })}
                  disabled={lib.busy}
                />
                {b.rating !== null && (
                  <button className="score" onClick={() => open(b)} aria-label={b.rating / 2 + ' stars'}>
                    <Star size={14} fill="currentColor" />
                    {b.rating / 2}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {books.length > limit && (
        <button className="secondary more" ref={more} onClick={() => setLimit((n) => n + 60)}>
          Show more books
        </button>
      )}
      {dismiss && notice && <Toast notice={notice} dismiss={dismiss} outsideFilter={hidden} />}
    </main>
  )
}

export default function App() {
  const [panels, setPanels] = useState<Panel[]>([])
  const depth = panels.length
  const closing = useRef(false)
  // The URL and browser history contain no titles, searches or book IDs.
  // Keep the Forward stack only in this page's memory.
  const trail = useRef<Panel[]>([])
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setScrolled(!entry.isIntersecting))
    observer.observe(document.querySelector('.masthead')!)
    return () => observer.disconnect()
  }, [])
  const lib = useLibrary(open)
  const { notify } = lib
  const dismiss = useCallback(() => notify(null), [notify])
  useEffect(() => {
    history.replaceState({ layer: 0 }, '')
    function pop(e: PopStateEvent) {
      closing.current = false
      const layer = e.state?.layer ?? 0
      setPanels(trail.current.slice(0, layer))
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  // Toast actions and delayed writes can outlive the panel that started them.
  function currentPanels() {
    return trail.current.slice(0, history.state?.layer ?? 0)
  }
  function push(panel: Panel) {
    if (closing.current) return
    dismiss()
    const next = [...currentPanels(), panel]
    history.pushState({ layer: next.length }, '')
    trail.current = next
    setPanels(next)
  }
  function pop(count = 1) {
    if (closing.current || !depth || currentPanels().at(-1) !== panels.at(-1)) return
    closing.current = true
    history.go(-count)
  }
  function open(book: Book) {
    const current = currentPanels().at(-1)
    if (current?.kind === 'detail' && current.id === book.id) {
      document.querySelector<HTMLButtonElement>('dialog:last-of-type .stars button')?.focus()
      return
    }
    push({ kind: 'detail', id: book.id })
  }
  function add() {
    push({ kind: 'search' })
  }
  function close() {
    pop(depth)
  }
  function content(panel: Panel) {
    switch (panel.kind) {
      case 'search':
        return (
          <SearchPanel
            lib={lib}
            open={open}
            target={panel.target}
            manual={(query) => push({ kind: 'manual', query })}
            editions={(original) => push({ kind: 'editions', original, target: panel.target })}
            done={panel.target ? () => pop() : close}
          />
        )
      case 'manual':
        return <Editor query={panel.query} lib={lib} done={close} open={open} />
      case 'settings':
        return <Settings lib={lib} />
      case 'editions':
        return (
          <Editions
            lib={lib}
            open={open}
            original={panel.original}
            target={panel.target}
            done={panel.target ? () => pop(2) : close}
          />
        )
      case 'delete':
        return <ConfirmRemove lib={lib} book={panel.book} back={() => pop()} close={close} />
      case 'edit':
      case 'detail': {
        const book = lib.books.find((b) => b.id === panel.id)
        if (!book) return <p className="scroll">This book is no longer in the library.</p>
        if (panel.kind === 'edit') return <Editor lib={lib} open={open} book={book} done={() => pop()} />
        return (
          <Detail
            book={book}
            lib={lib}
            edit={() => push({ kind: 'edit', id: book.id })}
            editions={() => push({ kind: 'search', target: book })}
            remove={() => push({ kind: 'delete', book })}
          />
        )
      }
    }
  }
  const current = panels.at(-1)
  const editorConflict = current?.kind === 'edit' && current.id === lib.notice?.staleId
  const toast = lib.notice && !editorConflict && <Toast notice={lib.notice} dismiss={dismiss} inside />
  return (
    <>
      <header className="masthead">
        <div className="wrap">
          <div className="brand">
            <img alt="" src="/mark.svg" />
            Bookshelf
          </div>
          <button
            className="icon settings-button"
            title="Library settings"
            aria-label="Library settings"
            onClick={() => push({ kind: 'settings' })}
          >
            <Settings2 size={21} />
          </button>
          <button className={'primary' + (scrolled && !lib.notice ? ' floating' : '')} onClick={add}>
            <Plus />
            Add book
          </button>
        </div>
      </header>
      <Shelf lib={lib} open={open} add={add} dismiss={depth ? undefined : dismiss} />
      {panels.map((panel, i) => (
        <Sheet
          title={panel.kind === 'search' && panel.target ? 'Find edition' : titles[panel.kind]}
          key={i}
          wide={panel.kind === 'search' || panel.kind === 'editions'}
          nav={{ back: () => pop(), close, depth: i + 1 }}
          toast={i === depth - 1 ? toast : null}
        >
          {content(panel)}
        </Sheet>
      ))}
    </>
  )
}
