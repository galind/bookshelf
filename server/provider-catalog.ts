import { setTimeout as delay } from 'node:timers/promises'
import { isbnKey, isIsbn, normalizeIsbn } from '../shared/isbn.ts'
import type { SearchResult } from '../shared/model.ts'
import { LookupError, MemoryCache, readLimited, retryAt, userAgent } from './provider-http.ts'

// Choose fields on the matched edition. The work-level ISBN and publisher arrays
// mix different editions and are unsafe to combine with a particular cover.
const fields = [
  'key',
  'title',
  'author_name',
  'first_publish_year',
  'edition_count',
  'cover_i',
  'editions',
  'editions.key',
  'editions.title',
  'editions.language',
  'editions.isbn',
  'editions.publisher',
  'editions.publish_date',
  'editions.cover_i',
].join(',')

type Row = Record<string, unknown>

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function clean(value: unknown, limit = 1024): string {
  return typeof value === 'string'
    ? value
        .normalize('NFC')
        .replace(/[\p{Cc}\s]+/gu, ' ')
        .trim()
        .slice(0, limit)
        .toWellFormed()
    : ''
}

function strings(value: unknown): string[] {
  return array(value)
    .map((item) => clean(item))
    .filter(Boolean)
}

const workPattern = /^OL[1-9]\d{0,15}W$/
const editionPattern = /^OL[1-9]\d{0,15}M$/

function id(value: unknown, pattern: RegExp): string {
  const token = clean(value).replace(/^\/(?:works|books)\//, '')
  return pattern.test(token) ? token : ''
}

function cover(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 2_000_000_000
    ? value
    : null
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })
function language(value: unknown): string {
  const code = clean(isRow(value) ? value.key : value).replace(/^\/languages\//, '')
  if (!/^[a-z]{2,3}$/i.test(code)) return ''
  return languageNames.of(code) ?? code
}

function publicationYear(value: unknown): string {
  return String(value ?? '').match(/\b[12]\d{3}\b/)?.[0] ?? ''
}

function normalizeEdition(row: Row, workId: string, isbn: string): SearchResult | undefined {
  const numbers = [...strings(row.isbn), ...strings(row.isbn_13), ...strings(row.isbn_10)]
    .map(normalizeIsbn)
    .filter(isIsbn)
  if (isbn && !numbers.some((entry) => isbnKey(entry) === isbn)) return

  return {
    title: clean(row.title),
    author: '',
    year: publicationYear(Array.isArray(row.publish_date) ? row.publish_date[0] : row.publish_date),
    isbn: isbn || numbers.find((entry) => entry.length === 13) || numbers[0] || '',
    language: language(array(row.language ?? row.languages)[0]),
    publisher: clean(strings(row.publisher ?? row.publishers).join(', '), 512),
    coverId: cover(row.cover_i) ?? array(row.covers).map(cover).find(Boolean) ?? null,
    editionId: id(row.key, editionPattern),
    workId,
    editionCount: 1,
  }
}

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

function distinct(results: SearchResult[], groupWorks: boolean): SearchResult[] {
  const seen = new Set<string>()
  return results.filter((book) => {
    const keys = [book.editionId, isbnKey(book.isbn)]
    if (groupWorks) keys.push(book.workId)
    if (!book.editionId && !book.isbn) {
      keys.push(
        JSON.stringify([
          fold(book.title),
          fold(book.author),
          book.publisher,
          book.year,
          book.language,
          book.coverId,
        ]),
      )
    }
    if (!book.title || keys.some((key) => key && seen.has(key))) return false
    for (const key of keys) if (key) seen.add(key)
    return true
  })
}

function searchResults(payload: Row, query: string, isbn: string): SearchResult[] {
  if (!Array.isArray(payload.docs)) throw new Error('Invalid search response')
  const needle = fold(query)
  const ranked: { score: number; result: SearchResult }[] = []
  for (const work of payload.docs.filter(isRow)) {
    const workId = id(work.key, workPattern)
    const editions = isRow(work.editions) ? array(work.editions.docs).filter(isRow) : []
    let selected = editions.map((row) => normalizeEdition(row, workId, isbn)).find(Boolean)
    // An English-language boost can pick a translation whose title doesn't
    // match the requested original. Show the work and leave the edition open.
    if (
      !isbn &&
      selected &&
      fold(clean(work.title)).includes(needle) &&
      !fold(selected.title).includes(needle)
    )
      selected = undefined
    if (isbn && !selected) continue
    const author = clean(strings(work.author_name).join(', '))
    const result = {
      title: clean(work.title),
      year: publicationYear(work.first_publish_year),
      language: '',
      publisher: '',
      isbn: '',
      editionId: '',
      workId,
      coverId: cover(work.cover_i),
      ...selected,
      author,
      editionCount:
        typeof work.edition_count === 'number' && Number.isSafeInteger(work.edition_count)
          ? Math.max(1, work.edition_count)
          : 1,
    }
    result.title ||= clean(work.title)
    const title = fold(result.title)
    const names = fold(author)
    const score =
      title === needle || names === needle
        ? 3
        : needle.split(' ').every((term) => (title + ' ' + names).includes(term))
          ? 2
          : fold(clean(work.title)).includes(needle)
            ? 1
            : 0
    ranked.push({ score, result })
  }
  ranked.sort((a, b) => b.score - a.score)
  return distinct(
    ranked.map((entry) => entry.result),
    true,
  ).slice(0, 10)
}

function editionResults(payload: Row, workId: string): SearchResult[] {
  if (!Array.isArray(payload.entries)) throw new Error('Invalid editions response')
  const items = payload.entries.filter(isRow).flatMap((row) => {
    const works = array(row.works).filter(isRow)
    if (works.length && !works.some((work) => id(work.key, workPattern) === workId)) return []
    return normalizeEdition(row, workId, '') ?? []
  })
  const score = (item: SearchResult) =>
    (item.coverId ? 4 : 0) +
    (item.isbn ? 2 : 0) +
    (['English', 'Spanish', 'Catalan'].includes(item.language) ? 1 : 0)
  return distinct(
    items.sort((a, b) => score(b) - score(a)),
    false,
  )
}

// These are catalog ranking hints only. Never exclude editions by language.
function languageHint(query: string): string {
  if (/[ç·èòà]|\b(?:els|les|dels|amb|llibre)\b|\b[ld]'/i.test(query)) return 'ca'
  if (/[ñáíóú¿¡]|\b(?:los|las|una|el|y|del|de|la)\b/i.test(query)) return 'es'
  return 'en'
}

const busy = () => new LookupError(429, 'Open Library is busy. Please try again in a moment.')

export class Catalog {
  private cache = new MemoryCache<SearchResult[]>(100, 5 * 60_000)
  private nextRequest = 0
  private pausedUntil = 0
  private request: typeof fetch
  private interval: number
  private timeout: number

  constructor(request = fetch, interval = 1050, timeout = 8_000) {
    this.request = request
    this.interval = interval
    this.timeout = timeout
  }

  async search(value: unknown): Promise<SearchResult[]> {
    if (typeof value !== 'string' || value.length > 256 || !/[\p{L}\p{N}]/u.test(value))
      throw new LookupError(400, 'Enter a title, an author or an ISBN (up to 256 characters).')
    const isbn = isbnKey(value)
    if (!isbn && /^[0-9X]{8,}$/.test(normalizeIsbn(value)))
      throw new LookupError(
        400,
        'Check the ISBN. It must have 10 or 13 characters and a valid check digit.',
      )

    // Reserve Solr operators for the adapter.
    const query = value
      .normalize('NFC')
      .replace(/[’‘]/g, "'")
      .replace(/[^\p{L}\p{N}\p{M}·']+/gu, ' ')
      .trim()
      .replace(/\b(AND|NOT|OR)\b/g, (token) => token.toLowerCase())
    const q = isbn ? 'isbn:' + isbn : query
    const lang = isbn ? 'en' : languageHint(query)
    return this.cache.get('search:' + q.toLowerCase() + ':' + lang, async () => {
      const run = async (term: string) => {
        const url = new URL('https://openlibrary.org/search.json')
        url.search = new URLSearchParams({ q: term, fields, limit: '8', lang }).toString()
        return searchResults(await this.read(url), query, isbn)
      }
      const matches = await run(q)
      // Broad prefix queries can be expensive. Try one only for an otherwise
      // empty text lookup and only with a meaningful prefix.
      if (!matches.length && !isbn && /\p{L}{4,}$/u.test(q)) return run(q + '*')
      return matches
    })
  }

  async editions(workId: string): Promise<SearchResult[]> {
    if (!workPattern.test(workId)) throw new LookupError(400, 'Invalid Open Library work.')
    return this.cache.get('editions:' + workId, async () => {
      const url = new URL('https://openlibrary.org/works/' + workId + '/editions.json?limit=80')
      return editionResults(await this.read(url), workId)
    })
  }

  private async read(url: URL): Promise<Row> {
    const now = Date.now()
    const wait = this.nextRequest - now
    if (now < this.pausedUntil || wait > 3 * this.interval) throw busy()
    this.nextRequest = Math.max(now, this.nextRequest) + this.interval
    if (wait > 0) await delay(wait)
    if (Date.now() < this.pausedUntil) throw busy()
    const signal = AbortSignal.timeout(this.timeout)
    try {
      const response = await this.request(url, {
        signal,
        redirect: 'error',
        headers: { 'User-Agent': userAgent(), Accept: 'application/json' },
      })
      if (!response.ok) {
        await response.body?.cancel()
        if (response.status === 429 || response.status === 403) {
          this.pausedUntil = retryAt(response)
          throw busy()
        }
        throw new Error('Catalog unavailable')
      }
      const payload: unknown = JSON.parse(
        (await readLimited(response, 2 * 1024 * 1024)).toString('utf8'),
      )
      if (!isRow(payload)) throw new Error('Invalid response')
      return payload
    } catch (error) {
      if (error instanceof LookupError) throw error
      if (signal.aborted)
        throw new LookupError(504, 'Open Library took too long to respond. Try again or add manually.')
      throw new LookupError(502, 'Open Library is unavailable. Try again or add manually.')
    }
  }
}
