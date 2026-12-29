import { useCallback, useEffect, useRef, useState } from 'react'
import {
  emptyMetadata,
  labels,
  type Book,
  type ImportReport,
  type Metadata,
  type Status,
} from '../shared/model.ts'
import { isbnKey, normalizeIsbn } from '../shared/isbn.ts'

export class ApiError extends Error {
  existing?: Book
}
export async function api<T>(
  url: string,
  options: RequestInit = {},
): Promise<{ data: T; status: number }> {
  let response
  try {
    response = await fetch('/api/' + url, {
      ...options,
      signal: options.signal ?? AbortSignal.timeout(30000),
    })
  } catch {
    throw new ApiError('Could not reach Bookshelf. Check the connection and try again.')
  }
  const data =
    response.status === 204
      ? undefined
      : await response.json().catch(() => {
          throw new ApiError('Bookshelf did not respond as expected. Try again.')
        })
  if (!response.ok) {
    const error = new ApiError(data.error || 'Something went wrong. Please try again.')
    error.existing = data.existing
    throw error
  }
  return { data, status: response.status }
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.'
}
export function metadata(book: Metadata): Metadata {
  return Object.fromEntries(
    Object.keys(emptyMetadata).map((key) => [key, book[key as keyof Metadata]]),
  ) as unknown as Metadata
}

export function fold(value: string) {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}|['’‘·]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function findMatches(books: Book[], book: Metadata) {
  const key = isbnKey(book.isbn || '')
  const exact = books.find(
    (b) => (book.editionId && book.editionId === b.editionId) || (key && key === isbnKey(b.isbn)),
  )
  const title = fold(book.title)
  const author = fold(book.author)
  const similar = books.find(
    (b) =>
      (book.workId && b.workId === book.workId) ||
      (title &&
        title.split(' ').join('') === fold(b.title).split(' ').join('') &&
        (!author || !b.author || author === fold(b.author))),
  )
  return { exact, similar }
}

export type Filter = Status | 'all'
export function visibleBooks(books: Book[], filter: Filter, query: string) {
  const tokens = fold(query).split(' ').filter(Boolean)
  const isbn = normalizeIsbn(query)
  const normalized = isbnKey(isbn)
  return books
    .filter((b) => {
      if (filter !== 'all' && filter !== b.status) return false
      if (!query.trim()) return true
      if (isbn && (b.isbn.includes(isbn) || (normalized && normalized === isbnKey(b.isbn)))) return true
      const text = fold(b.title + ' ' + b.author)
      return tokens.length > 0 && tokens.every((t) => text.includes(t))
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

function shortTitle(book: Book) {
  const letters = Array.from(book.title)
  return letters.length > 32 ? letters.slice(0, 30).join('') + '…' : book.title
}
export interface Notice {
  text: string
  addedId?: string
  staleId?: string
  error?: boolean
  action?: string
  onAction?: () => void
  undo?: () => void
}
type Change = Partial<Metadata & Pick<Book, 'status' | 'rating'>>
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID()
  // Private HTTP hosts may lack randomUUID but still support getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return Array.from(
    bytes,
    (n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0'),
  ).join('')
}
export function useLibrary(open: (book: Book) => void) {
  const [books, setBooks] = useState<Book[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, notify] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const epoch = useRef(0)
  const failedRequest = useRef<{ body: string; token: string } | null>(null)
  const loadBooks = useCallback(async () => {
    const serial = ++epoch.current
    try {
      const { data } = await api<Book[]>('books')
      if (serial === epoch.current) {
        setBooks(data)
        setLoadError('')
      }
    } catch (e) {
      if (serial === epoch.current) setLoadError(message(e))
    } finally {
      if (serial === epoch.current) setLoading(false)
    }
  }, [])
  const reload = useCallback(() => {
    if (!writing.current) return loadBooks()
  }, [loadBooks])
  useEffect(() => {
    void reload()
    function refresh() {
      if (document.visibilityState === 'visible') void reload()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [reload])

  function upsert(book: Book) {
    setBooks((current) => [book, ...current.filter((b) => b.id !== book.id)])
  }
  async function write<T>(fn: () => Promise<T>) {
    if (writing.current) return
    const serial = ++epoch.current
    writing.current = true
    setBusy(true)
    notify(null)
    try {
      return await fn()
    } finally {
      writing.current = false
      setBusy(false)
      if (serial === epoch.current && (loading || loadError)) void reload()
    }
  }
  function importBooks(file: File) {
    return write(async () => {
      if (file.size > 32 * 1024 * 1024) throw new Error('Choose a file smaller than 32 MB.')
      const { data: report } = await api<ImportReport>('import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: await file.text(),
      })
      // The report has counts only. Keep the write lock until the shelf catches
      // up, even if Settings closes before the import finishes.
      await loadBooks()
      return report
    })
  }
  async function save<T>(fn: () => Promise<T>, current?: Book) {
    try {
      return await write(fn)
    } catch (e) {
      const existing = e instanceof ApiError && e.existing
      if (existing) upsert(existing)
      if (existing && existing.id === current?.id) {
        notify({ text: 'This book changed elsewhere.', error: true, staleId: existing.id })
      } else {
        notify({
          text: message(e),
          error: true,
          ...(existing ? { action: 'Open', onAction: () => open(existing) } : {}),
        })
      }
    }
  }
  async function remove(book: Book, undo = false) {
    return save(async () => {
      await api('books/' + book.id, {
        method: 'DELETE',
        headers: { 'X-Book-Updated-At': book.updatedAt },
      })
      setBooks((current) => current.filter((b) => b.id !== book.id))
      notify({ text: undo ? 'Add undone.' : shortTitle(book) + ' removed.' })
      return true
    }, book)
  }
  async function create(details: Metadata, status: Status) {
    return save(async () => {
      const body = JSON.stringify({ ...metadata(details), status })
      const token = failedRequest.current?.body === body ? failedRequest.current.token : uuid()
      failedRequest.current = { body, token }
      const { data: book, status: code } = await api<Book>('books', {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': token },
      })
      failedRequest.current = null
      upsert(book)
      // A replay returns the latest revision, which may include someone else's edits.
      const created = code === 201
      notify({
        addedId: book.id,
        text: created
          ? shortTitle(book) + ' added to ' + labels[book.status]
          : 'Already saved · ' + labels[book.status],
        undo: created ? () => void remove(book, true) : undefined,
        action: created && book.status === 'finished' ? 'Rate' : 'Open',
        onAction: () => open(book),
      })
      return book
    })
  }
  async function update(book: Book, changes: Change, undo = false) {
    return save(async () => {
      const { data: saved } = await api<Book>('books/' + book.id, {
        method: 'PATCH',
        body: JSON.stringify(changes),
        headers: { 'Content-Type': 'application/json', 'X-Book-Updated-At': book.updatedAt },
      })
      upsert(saved)
      if (changes.status && changes.status !== book.status) {
        notify(
          undo
            ? { text: 'Restored to ' + labels[saved.status] }
            : {
                text: shortTitle(book) + ' moved to ' + labels[saved.status],
                undo: () => void update(saved, { status: book.status }, true),
                ...(saved.status === 'finished' ? { action: 'Rate', onAction: () => open(saved) } : {}),
              },
        )
      } else if (changes.rating === undefined) notify({ text: 'Book details saved.' })
      return saved
    }, book)
  }
  return { books, loading, loadError, reload, notice, notify, busy, remove, create, update, importBooks }
}
export type Library = ReturnType<typeof useLibrary>
