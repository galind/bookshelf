import { useRef, useState, type PointerEvent } from 'react'
import { BookCopy, Minus, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { emptyMetadata, type Metadata, type Status, type Book } from '../shared/model.ts'
import { isIsbn, normalizeIsbn } from '../shared/isbn.ts'
import { findMatches, metadata, type Library } from './library.ts'
import { Cover, Spinner, StatusPicker } from './ui.tsx'

function Rating({ book, lib }: { book: Book; lib: Library }) {
  const [preview, setPreview] = useState<number>()
  const [draft, setDraft] = useState<number | null>()
  const queue = useRef<{ value: number | null } | undefined>(undefined)
  const active = useRef(false)
  const rating = draft === undefined ? book.rating : draft
  const shown = preview ?? rating
  // Only dispatch the newest queued choice after the server returns the
  // previous revision. A failed write restores the last confirmed rating.
  async function choose(value: number | null) {
    setPreview(undefined)
    setDraft(value)
    queue.current = { value }
    if (active.current) return
    active.current = true
    let current = book
    while (queue.current) {
      const next = queue.current.value
      queue.current = undefined
      const result = await lib.update(current, { rating: next })
      if (!result) break
      current = result
    }
    active.current = false
    setDraft(undefined)
  }
  function pointerValue(e: PointerEvent<HTMLButtonElement>, i: number) {
    const rect = e.currentTarget.getBoundingClientRect()
    return (
      (i + 1) * 2 - (e.pointerType !== 'touch' && e.clientX < rect.left + rect.width / 2 - 1 ? 1 : 0)
    )
  }
  const disabled = lib.busy && !active.current
  return (
    <section className="rating" aria-label="Your rating">
      <div className="subheading">
        Your rating{' '}
        <strong aria-live="polite">
          {shown === null ? 'Unrated' : shown / 2 + ' / 5'}
          {draft !== undefined ? ' · Saving…' : ''}
        </strong>
      </div>
      <div className="star-controls">
        <button
          className="icon step"
          aria-label="Decrease by half a star"
          disabled={disabled || !rating}
          onClick={() => choose((rating ?? 1) - 1)}
        >
          <Minus size={19} />
        </button>
        <div
          className="stars"
          onPointerLeave={() => setPreview(undefined)}
          onKeyDown={(e) => {
            if (disabled) return
            const n = rating ?? 0
            if (['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
              e.preventDefault()
              void choose(
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? 10
                    : Math.max(
                        0,
                        Math.min(10, n + (['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1)),
                      ),
              )
            }
          }}
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <button
              key={i}
              aria-label={'Rate ' + (i + 1) + (i ? ' stars' : ' star')}
              disabled={disabled}
              onPointerMove={(e) => {
                if (e.pointerType === 'mouse') setPreview(pointerValue(e, i))
              }}
              onPointerDown={(e) => {
                if (e.button === 0) e.currentTarget.dataset.rating = String(pointerValue(e, i))
              }}
              onClick={(e) =>
                choose(
                  e.detail === 0 ? 2 * (i + 1) : Number(e.currentTarget.dataset.rating) || 2 * (i + 1),
                )
              }
            >
              <Star />
              <span style={{ width: Math.max(0, Math.min(100, ((shown ?? 0) - i * 2) * 50)) + '%' }}>
                <Star fill="currentColor" />
              </span>
            </button>
          ))}
        </div>
        <button
          className="icon step"
          aria-label="Increase by half a star"
          disabled={disabled || rating === 10}
          onClick={() => choose((rating ?? 0) + 1)}
        >
          <Plus size={19} />
        </button>
      </div>
      <div className="rating-links">
        <button className="text-button" disabled={disabled || rating === 0} onClick={() => choose(0)}>
          Set 0 stars
        </button>
        <button
          className="text-button"
          disabled={disabled || rating === null}
          onClick={() => choose(null)}
        >
          Clear rating
        </button>
      </div>
    </section>
  )
}

export function Detail({
  book,
  lib,
  edit,
  editions,
  remove,
}: {
  book: Book
  lib: Library
  edit: () => void
  editions: () => void
  remove: () => void
}) {
  return (
    <div className="scroll detail">
      <div className="identity">
        <Cover book={book} priority />
        <div>
          <h3>{book.title}</h3>
          <p>{book.author || 'Unknown author'}</p>
          <StatusPicker
            label="Reading status"
            value={book.status}
            disabled={lib.busy}
            className="outlined"
            onChoose={(status) => void lib.update(book, { status })}
          />
        </div>
      </div>
      <Rating book={book} lib={lib} />
      <dl>
        {Object.entries({
          Publisher: book.publisher,
          Year: book.year,
          Language: book.language,
          ISBN: book.isbn,
        })
          .filter(([, v]) => v)
          .map(([field, value]) => (
            <div key={field}>
              <dt>{field}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <div className="actions">
        <button className="secondary" disabled={lib.busy} onClick={edit}>
          <Pencil />
          Edit details
        </button>
        {
          <button className="secondary" disabled={lib.busy} onClick={editions}>
            <BookCopy />
            {book.workId ? 'Change edition' : 'Find edition'}
          </button>
        }
        <button
          className="icon danger"
          disabled={lib.busy}
          aria-label="Remove book"
          title="Remove book"
          onClick={remove}
        >
          <Trash2 size={19} />
        </button>
      </div>
    </div>
  )
}

export function ConfirmRemove({
  book,
  lib,
  back,
  close,
}: {
  book: Book
  lib: Library
  back: () => void
  close: () => void
}) {
  return (
    <div className="scroll confirm">
      <p>
        Remove <b>{book.title}</b> and its rating from your library? This can’t be undone.
      </p>
      <div className="actions">
        <button data-focus className="secondary" onClick={back}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={lib.busy}
          onClick={async () => {
            if (await lib.remove(book)) close()
          }}
        >
          Remove book
        </button>
      </div>
    </div>
  )
}
export function Editor({
  book,
  query = '',
  lib,
  done,
  open,
}: {
  book?: Book
  query?: string
  lib: Library
  done: () => void
  open: (b: Book) => void
}) {
  const isbnQuery = isIsbn(query) || /^[\dX]{8,}$/.test(normalizeIsbn(query))
  const [fields, setFields] = useState<Metadata>(() =>
    book
      ? metadata(book)
      : {
          ...emptyMetadata,
          title: isbnQuery ? '' : query,
          isbn: isIsbn(query) ? normalizeIsbn(query) : '',
        },
  )
  const [status, setStatus] = useState<Status>('want')
  const [warning, warn] = useState<Book>()
  const [cover, setCover] = useState(fields.coverId?.toString() ?? '')
  const [error, setError] = useState('')
  function input(
    key: 'title' | 'author' | 'publisher' | 'isbn' | 'year' | 'language',
    label: string,
    maxLength: number,
  ) {
    return (
      <label>
        {label}
        <input
          type="text"
          data-focus={key === 'title' || undefined}
          required={key === 'title'}
          maxLength={maxLength}
          value={fields[key]}
          onChange={(e) => {
            setFields({ ...fields, [key]: e.target.value })
            warn(undefined)
            setError('')
          }}
        />
      </label>
    )
  }
  async function submit() {
    if (!fields.title.trim()) return setError('Enter a title to save the book.')
    if (fields.isbn.trim() && !isIsbn(fields.isbn)) return setError('Check the ISBN or leave it blank.')
    if (cover && (!/^\d+$/.test(cover) || Number(cover) < 1 || Number(cover) > 2147483647))
      return setError('Enter a valid Open Library cover ID or leave it blank.')
    const { exact, similar } = findMatches(
      lib.books.filter((b) => b.id !== book?.id),
      fields,
    )
    if (exact || (similar && !book && !warning)) {
      warn(exact || similar)
      return
    }
    const details = { ...fields, coverId: cover ? Number(cover) : null }
    if (book && normalizeIsbn(details.isbn) !== book.isbn) details.editionId = ''
    const result = book ? await lib.update(book, details) : await lib.create(details, status)
    if (result) done()
  }
  const duplicate = warning && findMatches([warning], fields).exact
  return (
    <form
      className="editor"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="scroll">
        {!book && <p>Only a title is required.</p>}
        {input('title', 'Title', 1024)}
        {input('author', 'Author', 1024)}
        {!book && (
          <div className="field">
            Reading status
            <StatusPicker
              value={status}
              label="Reading status"
              className="outlined"
              onChoose={setStatus}
            />
          </div>
        )}
        <details open={!!book || isbnQuery || undefined}>
          <summary>Edition &amp; cover</summary>
          {input('isbn', 'ISBN', 128)}
          <div className="pair">
            {input('year', 'Year', 64)}
            {input('language', 'Language', 128)}
          </div>
          {input('publisher', 'Publisher', 512)}
          <label>
            Open Library cover ID
            <input
              inputMode="numeric"
              value={cover}
              maxLength={10}
              onChange={(e) => {
                setCover(e.target.value)
                setError('')
              }}
            />
          </label>
          <small>Leave blank to use a typeset cover.</small>
        </details>
      </div>
      <div className="footer">
        {error && <p role="alert">{error}</p>}
        {warning && (
          <p role="alert">
            {duplicate ? 'This edition is already saved.' : 'You may already have this book.'}{' '}
            <button type="button" className="text-button" onClick={() => open(warning)}>
              Open existing book
            </button>
          </p>
        )}
        <button className="primary" type="submit" disabled={lib.busy || !!duplicate}>
          {lib.busy ? <Spinner /> : book ? 'Save changes' : warning ? 'Add another copy' : 'Add book'}
        </button>
      </div>
    </form>
  )
}
