import { createHash, randomUUID } from 'node:crypto'
import { Router, type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { emptyMetadata, statuses, type Backup, type Book, type ImportReport } from '../shared/model.ts'
import { isbnKey, isIsbn, normalizeIsbn } from '../shared/isbn.ts'
import { editionPattern, maxCoverId, textLimits, workPattern } from '../shared/metadata.ts'
import { openDatabase, transaction } from './db.ts'

const text = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .refine((value) => value.isWellFormed() && !value.includes('\0'), 'Invalid text.')
const idOrBlank = (pattern: RegExp) => z.string().refine((value) => !value || pattern.test(value))
const editable = z.strictObject({
  title: text(textLimits.title).min(1),
  author: text(textLimits.author),
  isbn: text(textLimits.isbn)
    .refine((value) => !value || isIsbn(value), 'Check the ISBN or leave it blank.')
    .transform(normalizeIsbn),
  year: text(textLimits.year),
  publisher: text(textLimits.publisher),
  language: text(textLimits.language),
  editionId: idOrBlank(editionPattern),
  workId: idOrBlank(workPattern),
  coverId: z.int().positive().max(maxCoverId).nullable(),
  status: z.enum(statuses),
  rating: z.int().min(0).max(10).nullable(),
})
const createInput = editable.partial().required({ title: true })
const patchInput = editable.partial().refine((value) => Object.keys(value).length > 0)
const timestamp = z.iso.datetime().regex(/:\d\d:\d\d(?:\.\d{3})?Z$/)
const storedBook = editable
  .extend({
    id: z.uuid(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .refine((value) => Date.parse(value.createdAt) <= Date.parse(value.updatedAt), { path: ['updatedAt'] })
const backupInput = z.strictObject({ version: z.literal(1), books: z.custom<unknown[]>(Array.isArray) })

class LibraryError extends Error {
  code: number
  existing?: Book
  constructor(code: number, message: string, existing?: Book) {
    super(message)
    this.code = code
    this.existing = existing
  }
}

function validate<T>(schema: z.ZodType<T>, input: unknown, index?: number): T {
  const result = schema.safeParse(input)
  if (result.success) return result.data

  // Describe the first fault without echoing private data or unknown input keys.
  const issue = result.error.issues[0]
  const path = issue?.path ?? []
  const prefix = index !== undefined ? 'Book ' + (index + 1) + '. ' : ''
  const field = path.at(-1)
  let message = 'Check the book details and try again.'
  if (field === 'title')
    message = `Enter a title of up to ${textLimits.title.toLocaleString('en-US')} characters.`
  else if (field === 'isbn') message = 'Check the ISBN or leave it blank.'
  else if (field === 'rating') message = 'Rating must be 0 to 10 half-stars or null.'
  else if (field === 'version' || field === 'books') message = 'Choose a version 1 Bookshelf export.'
  else if (typeof field === 'string') message = 'Check the ' + field + ' field.'
  throw new LibraryError(400, prefix + message)
}

export function validateBackup(input: unknown): Backup {
  // Fail at the first malformed record, even on a large file. Validating the
  // whole array in one pass would materialize every validation error at once.
  const { version, books } = validate(backupInput, input)
  const parsed: Book[] = []
  for (const [index, book] of books.entries()) parsed.push(validate(storedBook, book, index))
  return { version, books: parsed }
}

// Only schema-defined names enter SQL. All values, including IDs, are bound.
const fields = Object.keys(storedBook.shape) as (keyof Book)[]
const columns = fields.join(', ')
function publicBook(row: Record<string, unknown>): Book {
  return Object.fromEntries(fields.map((field) => [field, row[field]])) as unknown as Book
}
function sameBook(a: Book, b: Book): boolean {
  return fields.every((key) => a[key] === b[key])
}

export function openLibrary(dataDir: string, onCover?: (id: number) => void) {
  const db = openDatabase(dataDir)
  const list = db.prepare('SELECT ' + columns + ' FROM books ORDER BY createdAt DESC, id')
  const insert = db.prepare(
    'INSERT INTO books (' +
      columns +
      ', isbnKey, requestKey, requestHash) VALUES (' +
      fields.map((field) => '$' + field).join(', ') +
      ', $isbnKey, $requestKey, $requestHash)',
  )
  const update = db.prepare(
    'UPDATE books SET ' +
      fields.map((key) => key + ' = $' + key).join(', ') +
      ', isbnKey = $isbnKey WHERE id = $id',
  )
  const byId = db.prepare('SELECT ' + columns + ' FROM books WHERE id = ?')
  const byRequest = db.prepare('SELECT ' + columns + ', requestHash FROM books WHERE requestKey = ?')
  const byIdentity = db.prepare(
    'SELECT ' +
      columns +
      " FROM books WHERE id <> ? AND (isbnKey = ? OR (editionId <> '' AND editionId = ?)) LIMIT 1",
  )
  const remove = db.prepare('DELETE FROM books WHERE id = ?')
  const cover = db.prepare('SELECT 1 FROM books WHERE coverId = ? LIMIT 1')
  const hasCover = (id: number) => Boolean(cover.get(id))

  function cacheAfterSave(id: number | null) {
    // Cover delivery is best effort. A failed fetch cannot turn a committed
    // write into a failed save or keep the response waiting on a provider.
    if (onCover && id !== null)
      void Promise.resolve()
        .then(() => onCover(id))
        .catch(() => undefined)
  }

  function exportBackup(): Backup {
    return { version: 1, books: list.all().map(publicBook) }
  }

  function match(book: Book) {
    const row = byIdentity.get(book.id, isbnKey(book.isbn) || null, book.editionId)
    return row && publicBook(row)
  }

  function importBackup(input: unknown, options: { dryRun?: boolean } = {}): ImportReport {
    const { books } = validateBackup(input)
    return transaction(
      db,
      () => {
        const report = { imported: 0, duplicates: 0, conflicts: 0 }
        for (const book of books) {
          const existing = byId.get(book.id)
          if (existing && sameBook(publicBook(existing), book)) report.duplicates++
          else if (existing || match(book)) report.conflicts++
          else {
            insert.run({
              ...book,
              isbnKey: isbnKey(book.isbn) || null,
              requestKey: null,
              requestHash: null,
            })
            report.imported++
          }
        }
        return report
      },
      options.dryRun,
    )
  }

  function checkIdentity(book: Book) {
    const existing = match(book)
    if (existing) throw new LibraryError(409, 'This edition is already in your library.', existing)
  }
  function current(id: string, expected?: string): Book {
    const row = byId.get(id)
    if (!row) throw new LibraryError(404, 'This book is no longer in your library.')
    const book = publicBook(row)
    if (expected !== undefined && expected !== book.updatedAt) {
      throw new LibraryError(409, 'This book changed elsewhere. Refresh and try again.', book)
    }
    return book
  }

  const router = Router()
  router.get('/books', (_, res) => res.json(exportBackup().books))
  router.get('/export', (_, res) => res.attachment('bookshelf.json').json(exportBackup()))
  router.post('/import', (req, res) => res.json(importBackup(req.body)))
  router.post('/books', (req, res) => {
    const details = {
      ...emptyMetadata,
      status: 'want' as const,
      rating: null,
      ...validate(createInput, req.body),
    }
    const requestKey = validate(z.uuid().optional(), req.get('Idempotency-Key')) ?? null
    const requestHash = requestKey && createHash('sha256').update(JSON.stringify(details)).digest('hex')
    const result = transaction(db, () => {
      const previous = requestKey && byRequest.get(requestKey)
      if (previous) {
        if (previous.requestHash !== requestHash)
          throw new LibraryError(409, 'This save request was already used.')
        return { code: 200, book: publicBook(previous) }
      }
      const now = new Date().toISOString()
      const book = { ...details, id: randomUUID(), createdAt: now, updatedAt: now }
      checkIdentity(book)
      insert.run({ ...book, isbnKey: isbnKey(book.isbn) || null, requestKey, requestHash })
      return { code: 201, book }
    })
    if (result.code === 201) cacheAfterSave(result.book.coverId)
    res.status(result.code).json(result.book)
  })
  router.patch('/books/:id', (req, res) => {
    const patch = validate(patchInput, req.body)
    const result = transaction(db, () => {
      const previous = current(req.params.id, req.get('X-Book-Updated-At'))
      const book = { ...previous, ...patch }
      if (sameBook(book, previous)) return { book: previous, newCover: null }
      checkIdentity(book)
      // Consecutive changes within one millisecond still need distinct versions.
      book.updatedAt = new Date(Math.max(Date.now(), Date.parse(previous.updatedAt) + 1)).toISOString()
      update.run({ ...book, isbnKey: isbnKey(book.isbn) || null })
      return { book, newCover: book.coverId !== previous.coverId ? book.coverId : null }
    })
    cacheAfterSave(result.newCover)
    res.json(result.book)
  })
  router.delete('/books/:id', (req, res) => {
    transaction(db, () => {
      const book = current(req.params.id, req.get('X-Book-Updated-At'))
      remove.run(book.id)
    })
    res.sendStatus(204)
  })
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (!(error instanceof LibraryError)) return next(error)
    res.status(error.code).json({ error: error.message, existing: error.existing })
  }
  router.use(errors)
  return { router, exportBackup, importBackup, hasCover, close: () => db.close() }
}
