import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { Catalog } from '../server/provider-catalog.ts'
import { cacheCover } from '../server/provider.ts'

// Opt-in only. Fixed public examples, no access to the user's database.
const catalog = new Catalog()
const examples = [
  ['Shadow of the Wind', /shadow of the wind/i],
  ['Cien años de soledad', /soledad/i],
  ['Mercè Rodoreda', /rodoreda/i],
  ['978-0-14-032872-1', /fantastic mr\.? fox/i],
] as const
for (const [query, expected] of examples) {
  const [book] = await catalog.search(query)
  assert.ok(book && expected.test(book.title + ' ' + book.author), 'Unexpected first match for ' + query)
  console.log(query, '→', book.title, '·', book.author, '·', book.language)
  if (query.startsWith('978-')) {
    assert.equal(book.isbn, '9780140328721')
    const editions = await catalog.editions(book.workId)
    assert.ok(editions.length > 1, 'Expected several editions')
    console.log('Other editions available for selection:', editions.length)
    assert.ok(book.coverId)
    await mkdir('.tmp', { recursive: true })
    const dir = await mkdtemp('.tmp/bookshelf-live-')
    try {
      const cover = await cacheCover(dir, book.coverId)
      assert.ok(cover)
      console.log('Verified JPEG, bytes:', cover.length)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
