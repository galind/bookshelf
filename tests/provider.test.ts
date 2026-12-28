import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import express from 'express'
import sharp from 'sharp'
import { isIsbn, isbnKey, normalizeIsbn } from '../shared/isbn.ts'
import { Catalog } from '../server/provider-catalog.ts'
import { Covers } from '../server/covers.ts'
import { providerRouter } from '../server/provider.ts'
import { MemoryCache, readLimited } from '../server/provider-http.ts'

test('lookup cache discards expired and oldest entries and never caches failures', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const cache = new MemoryCache<number>(2, 60_000)
  let count = 0
  const load = async () => ++count
  assert.equal(await cache.get('first', load), 1)
  assert.equal(await cache.get('first', load), 1)
  assert.equal(await cache.get('second', load), 2)
  assert.equal(await cache.get('third', load), 3)
  assert.equal(await cache.get('first', load), 4)
  t.mock.timers.tick(60_000)
  assert.equal(await cache.get('first', load), 5)
  await assert.rejects(
    cache.get('error', async () => {
      throw new Error('offline')
    }),
  )
  assert.equal(await cache.get('error', load), 6)
})

test('printed ISBNs validate both checksum algorithms, dashes and final X', () => {
  for (const isbn of [
    '0-8044-2957-x',
    'ISBN-10: 0 8044 2957 X',
    'ISBN 978–0–8044–2957–3',
    '9780804429573',
  ]) {
    assert.equal(isIsbn(isbn), true)
    assert.equal(isbnKey(isbn), '9780804429573')
  }
  assert.equal(isbnKey('0 14 032872 6'), '9780140328721')
  assert.equal(normalizeIsbn('0‐8044‐2957‐x'), '080442957X')
  for (const value of [
    '9780140328722',
    '0123',
    '978014032872X',
    '97801!0328721',
    '0000000000000',
    'x123456789',
    '0140328729',
  ]) {
    assert.equal(isIsbn(value), false)
    assert.equal(isbnKey(value), '')
  }
})

const edition = {
  key: '/books/OL7353617M',
  title: 'Fantastic Mr. Fox',
  publisher: ['Puffin'],
  publish_date: ['October 1, 1988'],
  language: ['eng'],
  isbn: ['0140328726', '9780140328721'],
  cover_i: 15152634,
}
const work = {
  key: '/works/OL45804W',
  title: 'Fantastic Mr Fox',
  author_name: ['Roald Dahl'],
  cover_i: 6498519,
  edition_count: 161,
  first_publish_year: 1970,
  editions: { docs: [edition] },
}

test('exact ISBN verifies the matched edition, never borrowing a different edition’s cover or ISBN', async () => {
  let calls = 0
  const wrong = {
    ...work,
    isbn: edition.isbn,
    editions: { docs: [{ ...edition, isbn: ['9780804429573'] }] },
  }
  const service = new Catalog(async (url, init) => {
    calls++
    assert.equal(new URL(String(url)).searchParams.get('q'), 'isbn:9780140328721')
    assert.equal(init?.redirect, 'error')
    assert.match(new Headers(init?.headers).get('user-agent') ?? '', /Bookshelf/)
    return Response.json({ docs: [wrong, work, work] })
  })
  const [results, again] = await Promise.all([
    service.search('0-14-032872-6'),
    service.search('978 0 14 032872 1'),
  ])
  assert.equal(calls, 1)
  assert.deepEqual(results, again)
  assert.deepEqual(results, [
    {
      title: 'Fantastic Mr. Fox',
      author: 'Roald Dahl',
      isbn: '9780140328721',
      workId: 'OL45804W',
      editionId: 'OL7353617M',
      coverId: 15152634,
      year: '1988',
      publisher: 'Puffin',
      language: 'English',
      editionCount: 161,
    },
  ])
  const mismatch = new Catalog(async () =>
    Response.json({ docs: [wrong, { title: 'Unverified', isbn: edition.isbn }] }),
  )
  assert.deepEqual(await mismatch.search('9780140328721'), [])
  const noImage = new Catalog(async () =>
    Response.json({ docs: [{ ...work, editions: { docs: [{ ...edition, cover_i: null }] } }] }),
  )
  assert.equal((await noImage.search('9780140328721'))[0].coverId, null)
})

test('translated titles, Catalan apostrophes, accented authors, and missing metadata', async () => {
  const cases = [
    {
      query: 'L’ombra del vent',
      workTitle: 'La sombra del viento',
      title: "L'ombra del vent",
      lang: 'ca',
      code: 'cat',
      name: 'Catalan',
    },
    {
      query: 'García Márquez',
      workTitle: 'Cien años de soledad',
      title: 'Cien años de soledad',
      lang: 'es',
      code: 'spa',
      name: 'Spanish',
    },
    {
      query: 'Shadow of the Wind',
      workTitle: 'La sombra del viento',
      title: 'The Shadow of the Wind',
      lang: 'en',
      code: 'eng',
      name: 'English',
    },
  ]
  for (const example of cases) {
    const service = new Catalog(async (url) => {
      const params = new URL(String(url)).searchParams
      assert.equal(params.get('lang'), example.lang)
      assert.equal(params.get('q'), example.query.replace('’', "'"))
      return Response.json({
        docs: [
          null,
          { key: 'invalid' },
          {
            title: example.workTitle,
            author_name: ['A', 'B'],
            editions: { docs: [{ title: example.title, language: [example.code] }] },
          },
        ],
      })
    })
    const results = await service.search(example.query)
    assert.equal(results.length, 1)
    assert.equal(results[0].language, example.name)
    assert.equal(results[0].title, example.title)
    assert.equal(results[0].author, 'A, B')
    assert.equal(results[0].isbn, '')
    assert.equal(results[0].coverId, null)
  }
  const sparse = new Catalog(async () =>
    Response.json({ docs: [{ title: 'No cover' }, { title: 'No cover' }, {}, null] }),
  )
  assert.equal((await sparse.search('No cover')).length, 1)
  const translated = new Catalog(async () =>
    Response.json({
      docs: [
        {
          ...work,
          title: 'Mirall trencat',
          editions: { docs: [{ ...edition, title: 'A broken mirror' }] },
        },
      ],
    }),
  )
  const [match] = await translated.search('Mirall trencat')
  assert.equal(match.title, 'Mirall trencat')
  assert.equal(match.editionId, '')
  assert.equal(match.isbn, '')
})

test('prefix fallback only runs for empty text matches and repeated queries reuse results', async () => {
  const queries: string[] = []
  const service = new Catalog(async (url) => {
    const q = new URL(String(url)).searchParams.get('q')!
    queries.push(q)
    return Response.json({ docs: q.endsWith('*') ? [work] : [] })
  }, 0)
  assert.equal((await service.search('Roald Fantas')).length, 1)
  assert.equal((await service.search('roald  fantas')).length, 1)
  assert.deepEqual(await service.search('1984'), [])
  assert.deepEqual(queries, ['Roald Fantas', 'Roald Fantas*', '1984'])
})

test('editions respect the requested work and keep separate editions with no ISBN', async () => {
  const service = new Catalog(async (url) => {
    assert.equal(new URL(String(url)).pathname, '/works/OL45804W/editions.json')
    return Response.json({
      entries: [
        { key: '/books/OL100M', title: 'Fox' },
        { key: '/books/OL101M', title: 'Fox' },
        {
          key: '/books/OL102M',
          title: 'El zorro',
          publish_date: '2001',
          publishers: ['Orilla'],
          languages: [{ key: '/languages/spa' }],
          isbn_10: ['0140328726'],
          covers: [-1, 42],
          works: [{ key: '/works/OL45804W' }],
        },
        { key: '/books/OL103M', title: 'El zorro', isbn_13: ['9780140328721'] },
        { title: 'Another', works: [{ key: '/works/OL1W' }] },
      ],
    })
  })
  const editions = await service.editions('OL45804W')
  assert.deepEqual(
    editions.map((item) => item.editionId),
    ['OL102M', 'OL100M', 'OL101M'],
  )
  assert.deepEqual(editions[0], {
    title: 'El zorro',
    author: '',
    isbn: '0140328726',
    year: '2001',
    publisher: 'Orilla',
    language: 'Spanish',
    coverId: 42,
    editionId: 'OL102M',
    workId: 'OL45804W',
    editionCount: 1,
  })
})

test('a provider throttle pauses further traffic and timeouts are recoverable', async () => {
  let calls = 0
  const throttled = new Catalog(async () => {
    calls++
    return new Response(null, { status: 429, headers: { 'retry-after': '60' } })
  }, 0)
  await assert.rejects(throttled.search('one'), { status: 429 })
  await assert.rejects(throttled.search('two'), { status: 429 })
  assert.equal(calls, 1)
  let stalled = true
  const slow = new Catalog(
    async (_url, init) => {
      if (stalled) await delay(500, undefined, { signal: init?.signal ?? undefined })
      return Response.json({ docs: [work] })
    },
    0,
    5,
  )
  await assert.rejects(slow.search('Fox'), { status: 504 })
  stalled = false
  assert.equal((await slow.search('Fox')).length, 1)
  const broken = new Catalog(async () => new Response('bad data'))
  await assert.rejects(broken.search('Fox'), { status: 502 })
})

async function temporary(t: TestContext) {
  await mkdir('.tmp', { recursive: true })
  const dir = await mkdtemp('.tmp/bookshelf-provider-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const exampleImage = async (width = 80, height = 120) =>
  sharp({ create: { width, height, channels: 3, background: '#125678' } })
    .png()
    .toBuffer()
const png = async (width?: number, height?: number) =>
  new Response(new Uint8Array(await exampleImage(width, height)), {
    headers: { 'content-type': 'image/png' },
  })
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })

test('cover requests follow only the expected Archive path and persist validated JPEGs only when saved', async (t) => {
  const dir = await temporary(t)
  const urls = [
    'https://covers.openlibrary.org/b/id/15152634-L.jpg?default=false',
    'https://archive.org/download/l_covers_0015/l_covers_0015_15.zip/0015152634-L.jpg',
    'https://ia800603.us.archive.org/view_archive.php?archive=/25/items/l_covers_0015/l_covers_0015_15.zip&file=0015152634-L.jpg',
  ]
  let i = 0
  const store = new Covers(async (url, init) => {
    const expected = urls[i++]
    assert.equal(String(url), expected)
    assert.equal(init?.redirect, 'manual')
    return i < urls.length ? redirect(urls[i]) : png()
  })
  assert.equal(await store.get(dir, 2_000_000_001, true), null)
  assert.equal(i, 0)
  const sample = await store.get(dir, 15152634, false)
  assert.ok(sample)
  assert.equal((await sharp(sample).metadata()).format, 'jpeg')
  assert.deepEqual(await readdir(dir), [])
  const saved = await store.get(dir, 15152634, true)
  assert.deepEqual(saved, sample)
  assert.equal(i, 3)
  assert.deepEqual(await readdir(dir + '/covers'), ['15152634.jpg'])
  const offline = new Covers(async () => {
    throw new Error('Offline')
  })
  assert.deepEqual(await offline.get(dir, 15152634, true), sample)
})

test('host, path, protocol, port, userinfo, size, content, format and dimensions are checked', async (t) => {
  const dir = await temporary(t)
  const path = '/download/l_covers_0015/l_covers_0015_15.zip/0015152634-L.jpg'
  for (const target of [
    'https://example.org' + path,
    'https://archive.org.example.org' + path,
    'http://archive.org' + path,
    'https://user@archive.org' + path,
    'https://archive.org:444' + path,
    'https://archive.org/other.jpg',
    'https://archive.org' + path.replace('2634', '2633'),
    '//127.0.0.1/',
  ]) {
    let calls = 0
    const store = new Covers(async () => {
      calls++
      return redirect(target)
    })
    assert.equal(await store.get(dir, 15152634, true), null)
    assert.equal(calls, 1)
  }
  for (const respond of [
    async () => new Response(null, { status: 404 }),
    async () => new Response('invalid', { headers: { 'content-type': 'image/jpeg' } }),
    async () =>
      new Response(new Uint8Array(await exampleImage()), { headers: { 'content-type': 'image/jpeg' } }),
    async () => new Response('<svg />', { headers: { 'content-type': 'image/svg+xml' } }),
    async () =>
      new Response(null, { headers: { 'content-type': 'image/jpeg', 'content-length': '100000000' } }),
    () => png(1, 1),
    () => png(6001, 32),
  ]) {
    assert.equal(await new Covers(respond).get(dir, 1, true), null)
  }
  await assert.rejects(readLimited(new Response('123456'), 5))
  assert.deepEqual(await readdir(dir), [])
})

test('router validates identifiers and handles provider failures without leaking private errors', async (t) => {
  let calls = 0
  const fail = async () => {
    calls++
    throw new Error('/some/private/path')
  }
  const dir = await temporary(t)
  const app = express().use(
    '/api',
    providerRouter(dir, () => false, new Catalog(fail, 0), new Covers(fail)),
  )
  const server = app.listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const request = (path: string) => fetch('http://127.0.0.1:' + address.port + '/api/' + path)
  for (const path of [
    'search',
    'search?q=9780140328722',
    'search?q=97801403',
    'search?q=X&q=Y',
    'search?q=' + 'a'.repeat(257),
    'editions/OL2M',
    'covers/1.1',
    'covers/1e9',
    'covers/0',
    'covers/2000000000',
  ]) {
    assert.equal((await request(path)).status, 400)
  }
  assert.equal(calls, 0)
  const unavailable = await request('search?q=1984')
  assert.equal(unavailable.status, 502)
  assert.equal(unavailable.headers.get('cache-control'), 'no-store')
  assert.doesNotMatch(await unavailable.text(), /private/)
  assert.equal((await request('covers/123')).status, 404)
  assert.equal(calls, 2)
})
