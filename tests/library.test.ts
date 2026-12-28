import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import express from 'express'
import { openLibrary, validateBackup } from '../server/library.ts'
import { Catalog } from '../server/provider-catalog.ts'
import { emptyMetadata, statuses, type Backup, type Book } from '../shared/model.ts'

function scratch(t: TestContext) {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync('.tmp/bookshelf-db-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function serve(t: TestContext, dir = scratch(t), onCover?: (id: number) => void) {
  const app = express()
  const library = openLibrary(dir, onCover)
  app.use('/api', express.json({ limit: '2mb' }), library.router)
  const server = app.listen(0, '127.0.0.1')
  let closed = false
  async function close() {
    if (closed) return
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
    library.close()
    closed = true
  }
  t.after(close)
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api'
  function request(method: string, path: string, data?: unknown, headers?: Record<string, string>) {
    return fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(data),
    })
  }
  async function json<T = Book>(
    method: string,
    path: string,
    data?: unknown,
    headers?: Record<string, string>,
  ) {
    const response = await request(method, path, data, headers)
    assert(response.ok, 'Expected a successful request to ' + path + ', received ' + response.status)
    return (await response.json()) as T
  }
  return { ...library, close, dir, request, json }
}

function fixture(overrides: Partial<Book> = {}): Book {
  return {
    ...emptyMetadata,
    id: randomUUID(),
    title: 'An invented story',
    status: 'want',
    rating: null,
    createdAt: '2019-01-02T03:04:05.000Z',
    updatedAt: '2021-06-07T08:09:10.000Z',
    ...overrides,
  }
}

test('title alone, revisions, all four statuses, restart, migration, guarded deletion', async (t) => {
  const app = await serve(t)
  assert.deepEqual(await app.json('GET', '/books'), [])
  const first = await app.json('POST', '/books', { title: '   El bosc de paper  ' })
  assert.equal(first.title, 'El bosc de paper')
  assert.equal(first.author, '')
  assert.equal(first.status, 'want')
  assert.equal(first.rating, null)
  assert.equal(first.createdAt, first.updatedAt)
  const path = '/books/' + first.id
  const details = {
    title: "L'arbre del vespre",
    author: 'María À. Llorenç, Ben O’Neil',
    language: 'Català',
    publisher: "Ink'; DROP TABLE books; --",
    year: '1984',
    isbn: '0-8044-2957-x',
    coverId: 135,
    editionId: 'OL112M',
    workId: 'OL567W',
  }
  let book = await app.json('PATCH', path, details)
  assert.deepEqual(book, { ...first, ...details, isbn: '080442957X', updatedAt: book.updatedAt })
  for (const status of [...statuses, 'reading', 'finished'] as const) {
    const next = await app.json('PATCH', path, { status })
    assert.deepEqual(next, { ...book, status, updatedAt: next.updatedAt })
    if (status !== book.status) assert(next.updatedAt > book.updatedAt)
    book = next
  }

  await app.close()
  const reopened = await serve(t, app.dir)
  assert.deepEqual(await reopened.json('GET', '/books'), [book])
  const stale = { 'X-Book-Updated-At': first.updatedAt }
  for (const method of ['PATCH', 'DELETE']) {
    const response = await reopened.request(
      method,
      path,
      method === 'PATCH' ? { rating: 0 } : undefined,
      stale,
    )
    assert.equal(response.status, 409)
    assert.deepEqual((await response.json()).existing, book)
  }
  assert.equal(
    (await reopened.request('DELETE', path, undefined, { 'X-Book-Updated-At': book.updatedAt })).status,
    204,
  )
  assert.equal((await reopened.request('DELETE', path)).status, 404)
  assert.equal((await reopened.request('PATCH', path, { rating: 3 })).status, 404)
  assert.deepEqual(await reopened.json('GET', '/books'), [])
})

test('all eleven half-star values and unrated survive API, SQL, status changes, export and restart', async (t) => {
  const app = await serve(t)
  const db = new DatabaseSync(join(app.dir, 'bookshelf.sqlite'))
  t.after(() => db.close())
  const expected: Book[] = []
  for (const rating of [null, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const book = await app.json('POST', '/books', {
      title: 'Book ' + String(rating),
      status: 'finished',
    })
    assert.equal(book.rating, null)
    const path = '/books/' + book.id
    const saved = await app.json('PATCH', path, { rating })
    assert.equal(saved.rating, rating)
    const after = await app.json('PATCH', path, { status: 'dnf' })
    assert.equal(after.rating, rating)
    assert.equal(db.prepare('SELECT rating FROM books WHERE id = ?').get(book.id)?.rating, rating)
    assert.equal((await app.json('PATCH', path, { rating: null })).rating, null)
    const rerated = await app.json('PATCH', path, { rating })
    expected.push(rerated)
  }
  const exported = await app.json<Backup>('GET', '/export')
  assert.deepEqual(new Set(exported.books), new Set(expected))

  const restored = await serve(t)
  assert.deepEqual(await restored.json('POST', '/import', exported), {
    imported: 12,
    duplicates: 0,
    conflicts: 0,
  })
  assert.deepEqual(await restored.json('GET', '/export'), exported)
  await restored.close()
  const reopened = await serve(t, restored.dir)
  assert.deepEqual(reopened.exportBackup(), exported)
})

test('a long provider result fits a single save and round trips through the version 1 backup', async (t) => {
  const edition = {
    key: '/books/OL1234567890123456M',
    title: 't'.repeat(1023) + '📚',
    publisher: ['p'.repeat(513)],
    cover_i: 2_000_000_000,
  }
  const work = {
    key: '/works/OL1234567890123456W',
    author_name: ['a'.repeat(1024), 'Another author'],
    editions: { docs: [edition] },
  }
  const catalog = new Catalog(async () => Response.json({ docs: [work] }))
  const [{ editionCount, ...details }] = await catalog.search('long title')
  assert.equal(editionCount, 1)
  assert.equal(details.title.length, 1024)
  assert(details.title.isWellFormed())
  assert.equal(details.author.length, 1024)
  assert.equal(details.publisher.length, 512)
  assert.equal(details.coverId, null)
  assert.equal(details.workId, 'OL1234567890123456W')
  assert.equal(details.editionId, 'OL1234567890123456M')

  const app = await serve(t)
  const book = await app.json('POST', '/books', details)
  assert.partialDeepStrictEqual(book, details)
  const backup = await app.json<Backup>('GET', '/export')
  const restored = await serve(t)
  assert.equal(restored.importBackup(backup).imported, 1)
  assert.deepEqual(restored.exportBackup(), { version: 1, books: [book] })
})

test('stored metadata allows the full input range including reserved demo cover IDs', async (t) => {
  const app = await serve(t)
  const book = await app.json('POST', '/books', {
    title: 'Example',
    isbn: '0' + '-'.repeat(118) + '140328726',
    language: 'L'.repeat(128),
    year: 'Y'.repeat(64),
    coverId: 2_147_483_647,
  })
  assert.equal(book.isbn, '0140328726')
  assert.equal(book.coverId, 2_147_483_647)
  assert.deepEqual(app.exportBackup().books, [book])
})

test('invalid input cannot change existing data, ratings must be integers in [0,10] or null', async (t) => {
  const app = await serve(t)
  const book = await app.json('POST', '/books', { title: 'First', rating: 0 })
  const invalid = [
    { title: '' },
    { title: '   ' },
    { title: '\u0000' },
    { title: '\ud800' },
    { title: 't'.repeat(1025) },
    { author: ['x'] },
    { author: 'a'.repeat(1025) },
    { publisher: 'p'.repeat(513) },
    { language: 'L'.repeat(129) },
    { isbn: '0' + '-'.repeat(119) + '140328726' },
    { isbn: '9780140328720' },
    { isbn: 'ISBN -' },
    { year: 1985 },
    { year: 'Y'.repeat(65) },
    { editionId: '../OL301M' },
    { editionId: 'OL12345678901234567M' },
    { workId: 'OL12345678901234567W' },
    { workId: 'OL301M' },
    { coverId: 0 },
    { coverId: 1.5 },
    { coverId: 2147483648 },
    { coverId: '1' },
    { cover: 'https://example.com' },
    { status: 'abandoned' },
    { status: null },
    { status: '' },
    { notes: 'unexpected' },
    { id: randomUUID() },
    { createdAt: book.createdAt },
    { updatedAt: book.updatedAt },
    ...[-1, -0.5, 0.5, 1.1, 3.5, 10.5, 11, 100, true, false, '0', '', [], {}].map((rating) => ({
      rating,
    })),
  ]
  for (const patch of invalid) {
    for (const method of ['POST', 'PATCH']) {
      const response =
        method === 'POST'
          ? await app.request('POST', '/books', { title: 'Another', ...patch })
          : await app.request('PATCH', '/books/' + book.id, patch)
      assert.equal(response.status, 400, JSON.stringify(patch))
      assert.equal(typeof (await response.json()).error, 'string')
    }
  }
  assert.equal((await app.request('POST', '/books', {})).status, 400)
  assert.equal((await app.request('PATCH', '/books/' + book.id, {})).status, 400)
  assert.deepEqual(app.exportBackup().books, [book])

  const db = new DatabaseSync(join(app.dir, 'bookshelf.sqlite'))
  t.after(() => db.close())
  for (const rating of [-1, 0.5, 3.5, 11])
    assert.throws(() => db.prepare('UPDATE books SET rating = ?').run(rating))
  assert.throws(() => db.prepare('UPDATE books SET status = ?').run('archive'))
  assert.throws(() => db.prepare('UPDATE books SET title = ?').run(' '))
  assert.deepEqual(app.exportBackup().books, [book])
})

test('two connections cannot duplicate an ISBN or edition; similar metadata is allowed', async (t) => {
  const a = await serve(t)
  const b = await serve(t, a.dir)
  const details = { title: 'The Night', author: 'A. Writer', editionId: 'OL222M', workId: 'OL333W' }
  const responses = await Promise.all([
    a.request('POST', '/books', { ...details, isbn: '0-14-032872-6' }),
    b.request('POST', '/books', { ...details, isbn: '978 0 14 032872 1' }),
  ])
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409])
  const [book] = a.exportBackup().books
  assert(book)
  for (const response of responses) {
    const body = await response.json()
    assert.deepEqual(response.ok ? body : body.existing, book)
  }
  assert.equal((await b.request('POST', '/books', details)).status, 409)
  assert.equal(
    (await b.request('POST', '/books', { title: 'Matilda', isbn: '9780140328721' })).status,
    409,
  )
  const other = await b.json('POST', '/books', { ...details, editionId: 'OL223M' })
  assert.equal((await a.request('PATCH', '/books/' + other.id, { isbn: '0140328726' })).status, 409)
  assert.equal(
    (await a.request('PATCH', '/books/' + other.id, { editionId: book.editionId })).status,
    409,
  )
  assert.equal(b.exportBackup().books.length, 2)
  assert.equal((await a.request('POST', '/books', { ...details, editionId: '' })).status, 201)
  assert.equal((await b.request('POST', '/books', { ...details, editionId: '' })).status, 201)
  assert.equal(a.exportBackup().books.length, 4)
})

test('idempotent manual retries persist, respect later edits and never leak request keys', async (t) => {
  const app = await serve(t)
  const headers = { 'Idempotency-Key': randomUUID() }
  const data = { title: 'Unexpected Rain', status: 'dnf', rating: 0 }
  const [a, b] = await Promise.all([
    app.json('POST', '/books', data, headers),
    app.json('POST', '/books', data, headers),
  ])
  assert.deepEqual(a, b)
  const edited = await app.json('PATCH', '/books/' + a.id, { rating: 7, status: 'finished' })
  await app.close()
  const reopened = await serve(t, app.dir)
  assert.deepEqual(await reopened.json('POST', '/books', data, headers), edited)
  assert.deepEqual(reopened.exportBackup().books, [edited])
  assert.equal(
    (await reopened.request('POST', '/books', { title: 'Something else' }, headers)).status,
    409,
  )
  assert.equal(
    (await reopened.request('POST', '/books', data, { 'Idempotency-Key': 'invalid' })).status,
    400,
  )
  assert.deepEqual(Object.keys(edited).sort(), Object.keys(fixture()).sort())
})

test('import validates the entire file, reports conflicts, skips duplicates and never overwrites edits', async (t) => {
  const app = await serve(t)
  const first = fixture({
    title: 'Un dia d’hivern',
    isbn: '0140328726',
    coverId: 129,
    language: 'Català',
    editionId: 'OL31M',
    rating: 0,
  })
  const second = fixture({ title: 'Mesos de llum', status: 'reading' })
  const backup = { version: 1, books: [first, second] }
  assert.deepEqual(validateBackup(backup), backup)
  assert.deepEqual(app.importBackup(backup, { dryRun: true }), {
    imported: 2,
    duplicates: 0,
    conflicts: 0,
  })
  assert.deepEqual(app.exportBackup().books, [])
  assert.deepEqual(await app.json('POST', '/import', backup), {
    imported: 2,
    duplicates: 0,
    conflicts: 0,
  })
  assert.deepEqual(await app.json('POST', '/import', backup), {
    imported: 0,
    duplicates: 2,
    conflicts: 0,
  })
  const exportResponse = await app.request('GET', '/export')
  assert.match(exportResponse.headers.get('content-disposition') ?? '', /attachment.*bookshelf\.json/)
  assert.deepEqual(new Set((await exportResponse.json()).books), new Set(backup.books))

  await app.json('PATCH', '/books/' + first.id, { rating: null, title: 'Edited' })
  const original = app.exportBackup()
  assert.deepEqual(
    app.importBackup({
      ...backup,
      books: [first, second, fixture({ isbn: '9780140328721' }), fixture({ editionId: 'OL31M' })],
    }),
    { imported: 0, duplicates: 1, conflicts: 3 },
  )
  assert.deepEqual(app.exportBackup(), original)

  for (const bad of [
    { version: 2, books: [] },
    { version: 1, extra: true, books: [] },
    { version: 1, books: null },
    ...[
      { rating: 1.5 },
      { rating: undefined },
      { rating: '0' },
      { status: 'other' },
      { id: 'invalid' },
      { createdAt: 'not-a-date' },
      { updatedAt: '2019-02-29T03:04:05.000Z' },
      { updatedAt: '2012-01-02T03:04:05.000Z' },
      { url: 'http://example.test' },
    ].map((fields) => ({ version: 1, books: [fixture(), { ...second, ...fields }] })),
  ]) {
    const response = await app.request('POST', '/import', bad)
    assert.equal(response.status, 400, JSON.stringify(bad))
    if (bad.books?.length) assert.match((await response.json()).error, /Book 2/)
    assert.deepEqual(app.exportBackup(), original)
  }
})

test('SQLite failure on the second insert rolls back the first and releases the transaction', async (t) => {
  const app = await serve(t)
  const db = new DatabaseSync(join(app.dir, 'bookshelf.sqlite'))
  t.after(() => db.close())
  db.exec(
    "CREATE TRIGGER simulate_error BEFORE INSERT ON books WHEN NEW.title = 'Fail' BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
  )
  const input = { version: 1, books: [fixture(), fixture({ title: 'Fail' })] }
  assert.throws(() => app.importBackup(input), /forced failure/)
  assert.deepEqual(app.exportBackup().books, [])
  db.exec('DROP TRIGGER simulate_error')
  assert.equal(app.importBackup(input).imported, 2)
})

test('cover failure leaves books saved; only new single-book links request a cover', async (t) => {
  const covers: number[] = []
  const app = await serve(t, scratch(t), async (id) => {
    covers.push(id)
    throw new Error('offline')
  })
  const headers = { 'Idempotency-Key': randomUUID() }
  const data = { title: 'Example', coverId: 123 }
  const book = await app.json('POST', '/books', data, headers)
  assert.equal(app.hasCover(123), true)
  await app.json('POST', '/books', data, headers)
  await app.json('PATCH', '/books/' + book.id, { rating: 7 })
  await app.json('PATCH', '/books/' + book.id, { coverId: 456 })
  assert.equal(app.hasCover(123), false)
  assert.equal(app.hasCover(456), true)
  await app.json('PATCH', '/books/' + book.id, { coverId: null })
  assert.equal(app.hasCover(456), false)
  app.importBackup({ version: 1, books: [fixture({ coverId: 789 })] })
  assert.equal(app.hasCover(789), true)
  assert.deepEqual(covers, [123, 456])
})

test('a stopped data-directory backup restores the database and local covers together', async (t) => {
  const source = await serve(t)
  const book = await source.json('POST', '/books', { title: 'Original', coverId: 123, rating: 0 })
  const marker = join('covers', 'test-marker')
  mkdirSync(join(source.dir, 'covers'))
  writeFileSync(join(source.dir, marker), 'Cover cache')
  await source.close()
  const archive = scratch(t)
  cpSync(source.dir, archive, { recursive: true })
  const restoredDir = scratch(t)
  cpSync(archive, restoredDir, { recursive: true })
  const restored = await serve(t, restoredDir)
  assert.deepEqual(restored.exportBackup().books, [book])
  assert.equal(readFileSync(join(restoredDir, marker), 'utf8'), 'Cover cache')
  assert.equal((await restored.json('PATCH', '/books/' + book.id, { rating: 10 })).rating, 10)
  await restored.close()
  const reopened = await serve(t, restoredDir)
  assert.equal(reopened.exportBackup().books[0]?.rating, 10)
})

test('future schema versions are refused without modifying rows or version', async (t) => {
  const app = await serve(t)
  await app.json('POST', '/books', { title: 'Future book' })
  await app.close()
  const db = new DatabaseSync(join(app.dir, 'bookshelf.sqlite'))
  t.after(() => db.close())
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 1)
  db.exec('PRAGMA user_version = 9999')
  assert.throws(() => openLibrary(app.dir), /Unsupported Bookshelf database version/)
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 9999)
  assert.equal(db.prepare('SELECT title FROM books').get()?.title, 'Future book')
})

test('large collection with no strong identifiers remains distinct through repeat import', async (t) => {
  const app = await serve(t)
  const backup = {
    version: 1,
    books: Array.from({ length: 3000 }, (_, i) =>
      fixture({
        title: 'An invented story ' + i,
        author: 'À. Author',
        status: statuses[i % 4],
        rating: i % 12 === 11 ? null : i % 12,
      }),
    ),
  }
  assert.equal(app.importBackup(backup).imported, 3000)
  assert.equal(app.importBackup(backup).duplicates, 3000)
  const exported = await app.json<Backup>('GET', '/export')
  assert.equal(exported.books.length, 3000)
  assert.equal(new Set(exported.books.map((book) => book.id)).size, 3000)
})
