// One-way, offline converter for a single-user BookLogr v1.11.1 snapshot.
// Source references, data mappings and recovery steps live in docs/booklogr.md.
import { createHash } from 'node:crypto'
import { existsSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { isbnKey, isIsbn, normalizeIsbn } from '../shared/isbn.ts'
import { textLimits } from '../shared/metadata.ts'
import { emptyMetadata, labels, statuses, type Backup, type Status } from '../shared/model.ts'
import { validateBackup } from '../server/library.ts'

const usage = 'npm run booklogr -- path/to/books.db [--dry-run | --write path/to/new.json]'
const statusMap = new Map<string, Status>([
  ['To be read', 'want'],
  ['Currently reading', 'reading'],
  ['Read', 'finished'],
  ['Did not finish', 'dnf'],
])

class ConversionError extends Error {}

function verifySchema(db: DatabaseSync) {
  const tables = db
    .prepare('PRAGMA main.table_list')
    .all()
    .filter((r) => r.type === 'table')
    .map((r) => r.name)
  const expected = ['books', 'alembic_version', 'notes', 'reading_sessions']
  if (expected.some((name) => !tables.includes(name))) {
    throw new ConversionError('Required BookLogr tables are missing. Check the snapshot and version.')
  }
  const versions = db.prepare('SELECT version_num FROM alembic_version').all()
  const columns = db.prepare('PRAGMA main.table_xinfo(books)').all()
  const names = [
    'id',
    'title',
    'isbn',
    'description',
    'reading_status',
    'current_page',
    'total_pages',
    'author',
    'owner_id',
    'rating',
    'created_on',
  ]
  const ratingType = columns.find((c) => c.name === 'rating')?.type
  if (
    versions.length !== 1 ||
    versions[0].version_num !== '85ac23ba45cb' ||
    columns.length !== names.length ||
    columns.some((c) => c.hidden || !names.includes(String(c.name))) ||
    !columns.some((c) => c.name === 'id' && c.type === 'INTEGER' && c.pk === 1) ||
    String(ratingType).replaceAll(' ', '').toUpperCase() !== 'NUMERIC(3,2)'
  ) {
    throw new ConversionError('Unexpected schema. This converter only supports BookLogr v1.11.1.')
  }
  if (db.prepare('PRAGMA quick_check(books)').get()?.quick_check !== 'ok') {
    throw new ConversionError('The books table failed the SQLite integrity check.')
  }
}

// A fixed application namespace and owner + book ID yield a stable UUIDv8.
// User edits to titles, ratings or ISBNs never affect identity on a rerun.
function migratedId(id: number) {
  const hex = createHash('sha256')
    .update('bookshelf:booklogr:1:' + id)
    .digest('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '8' + hex.slice(13, 16),
    '8' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-')
}

function sourceTime(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?$/.exec(value)
  if (!match) return
  const utc = match[1] + 'T' + match[2] + '.' + (match[3] ?? '').padEnd(3, '0').slice(0, 3) + 'Z'
  const time = new Date(utc)
  if (Number.isFinite(time.getTime()) && time.toISOString() === utc) return utc
}

function convert(db: DatabaseSync, snapshotTime: string): Backup {
  verifySchema(db)
  const ignored = db
    .prepare(
      `
    SELECT count(description) AS descriptions, count(current_page) AS progress, count(total_pages) AS lengths,
      (SELECT count(*) FROM notes) AS notes, (SELECT count(*) FROM reading_sessions) AS sessions
    FROM books
  `,
    )
    .get()!
  console.log(
    'Excluded',
    ignored.descriptions,
    'descriptions,',
    ignored.progress,
    'page entries,',
    ignored.lengths,
    'page totals,',
    ignored.notes,
    'notes or quotes and',
    ignored.sessions,
    'reading sessions.',
  )
  console.log('Accounts, settings, tasks, files and cover images are excluded.')

  const candidate: Backup = { version: 1, books: [] }
  const editions = new Map<string, number>()
  const similar = new Map<string, number>()
  const errors: string[] = []
  const warnings: string[] = []
  let total = 0
  for (const row of db
    .prepare(
      'SELECT id, owner_id, title, author, isbn, rating, reading_status, created_on FROM books ORDER BY id',
    )
    .iterate()) {
    total++
    const id = row.id
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
      errors.push('Invalid source ID at row ' + total)
      continue
    }
    const label = 'Book ' + id + '. '
    const status = typeof row.reading_status === 'string' && statusMap.get(row.reading_status)
    const created = row.created_on === null ? snapshotTime : sourceTime(row.created_on)
    const rating = row.rating
    const isbn = typeof row.isbn === 'string' ? row.isbn.trim() : ''
    const author = row.author ?? ''
    if (row.owner_id !== 1) errors.push(label + 'Unexpected owner. Use a single-user snapshot.')
    if (!status) errors.push(label + 'Unknown reading status.')
    if (!created) errors.push(label + 'Invalid creation time.')
    if (row.created_on === null)
      warnings.push(label + 'Missing creation time. Using the snapshot modification time.')
    if (
      rating !== null &&
      (typeof rating !== 'number' || rating < 0 || rating > 5 || !Number.isInteger(2 * rating))
    ) {
      errors.push(label + 'Rating cannot be expressed in half-stars from 0 to 5.')
    }
    if (
      typeof row.title !== 'string' ||
      !row.title.trim() ||
      row.title.trim().length > textLimits.title ||
      row.title.includes('\0')
    )
      errors.push(label + 'Invalid title.')
    if (typeof author !== 'string' || author.trim().length > textLimits.author || author.includes('\0'))
      errors.push(label + 'Invalid author.')
    if ((row.isbn !== null && typeof row.isbn !== 'string') || (isbn && !isIsbn(isbn)))
      errors.push(label + 'Invalid ISBN.')
    const key = isbnKey(isbn)
    if (key && editions.has(key))
      errors.push(label + 'Duplicate ISBN with book ' + editions.get(key) + '.')
    else if (key) editions.set(key, id)

    if (
      !status ||
      !created ||
      typeof row.title !== 'string' ||
      typeof author !== 'string' ||
      (rating !== null && typeof rating !== 'number')
    )
      continue
    const pair = JSON.stringify([row.title.trim(), author.trim()]).normalize('NFC').toLowerCase()
    if (similar.has(pair))
      warnings.push(
        label + 'Same title and author as book ' + similar.get(pair) + '. Review both editions.',
      )
    else similar.set(pair, id)
    candidate.books.push({
      ...emptyMetadata,
      id: migratedId(id),
      title: row.title.trim(),
      author: author.trim(),
      isbn: normalizeIsbn(isbn),
      status,
      rating: rating === null ? null : rating * 2,
      createdAt: created,
      updatedAt: created,
    })
  }
  console.log('Found', total, 'source books.')
  for (const warning of warnings) console.warn('Review.', warning)
  if (errors.length)
    throw new ConversionError(
      errors.join('\n') + '\nResolve all errors in a separate working copy. No export was written.',
    )
  const backup = validateBackup(candidate)
  if (backup.books.length !== total)
    throw new ConversionError('Row counts differ. No export was written.')
  for (const status of statuses)
    console.log(labels[status], backup.books.filter((b) => b.status === status).length)
  console.log(
    'Unrated',
    backup.books.filter((b) => b.rating === null).length,
    '· Zero stars',
    backup.books.filter((b) => b.rating === 0).length,
  )
  return backup
}

function main() {
  const { positionals, values } = parseArgs({
    options: { help: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, write: { type: 'string' } },
    allowPositionals: true,
  })
  if (values.help) return console.log(usage)
  if (
    positionals.length !== 1 ||
    (values.write !== undefined && (values['dry-run'] || !values.write.endsWith('.json')))
  ) {
    throw new ConversionError(usage)
  }
  const source = realpathSync(positionals[0])
  const file = statSync(source)
  if (!file.isFile() || ['-wal', '-shm', '-journal'].some((s) => existsSync(source + s))) {
    throw new ConversionError(
      'Use a consistent, standalone SQLite backup. Do not remove sidecars from a live database.',
    )
  }
  const db = new DatabaseSync(pathToFileURL(source).href + '?immutable=1', { readOnly: true })
  let backup: Backup
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;')
    backup = convert(db, file.mtime.toISOString())
  } finally {
    db.close()
  }

  if (values.write === undefined) {
    console.log(
      'Dry run complete. No files written. Use --write path/to/new.json to create an import file.',
    )
    return
  }
  writeFileSync(values.write, JSON.stringify(backup) + '\n', { flag: 'wx', mode: 0o600 })
  console.log('Created a Bookshelf JSON file. Import it from the library to finish.')
}

try {
  main()
} catch (error) {
  if (error instanceof ConversionError) console.error(error.message)
  else if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
    console.error('Output already exists. Choose a new JSON filename.')
  else console.error('Check the command, file permissions and BookLogr v1.11.1 snapshot.\n' + usage)
  process.exitCode = 1
}
