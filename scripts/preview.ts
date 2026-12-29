import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { chromium, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { jackets, seed } from '../demo/seed.ts'
import { createApp } from '../server/app.ts'

// Generate only from known public fixtures, never from a running user instance.
mkdirSync('.tmp', { recursive: true })
mkdirSync('preview', { recursive: true })
const dir = mkdtempSync('.tmp/screens-')
const fixtures = jackets()
fixtures.get('/search', (_req, res) => {
  res.json(
    [0, 1, 11, 6].map((i) => {
      const { title, author, language, year, coverId } = seed.books[i]
      return {
        title,
        author,
        language,
        year,
        coverId,
        editionCount: 3,
        editionId: 'OL' + (10 + i) + 'M',
        workId: 'OL' + (10 + i) + 'W',
        publisher: '',
        isbn: '',
      }
    }),
  )
})
fixtures.use((_req, res) => res.sendStatus(404))
const { app, library } = createApp({ dataDir: dir, fixtures })
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const address = server.address()
assert(address && typeof address !== 'string')
const url = 'http://127.0.0.1:' + address.port
try {
  for (const [width, height, engine] of [
    [1440, 1110, chromium],
    [375, 812, webkit],
    [430, 932, chromium],
    [820, 1180, webkit],
  ] as const) {
    const browser = await engine.launch()
    try {
      const phone = width < 600
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile: phone,
        hasTouch: width < 900,
        colorScheme: 'light',
        reducedMotion: 'reduce',
      })
      const errors: string[] = []
      page.on('pageerror', (err) => errors.push(err.message))
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text())
      })
      async function snap(view: string, keep = false) {
        // Chromium may not have started loading lazy covers on the first frame.
        await page.waitForFunction(() =>
          [...document.images].every(
            (el) => el.getBoundingClientRect().top >= innerHeight || el.complete,
          ),
        )
        await page.evaluate(async () => {
          await document.fonts.ready
          await Promise.all(
            [...document.images]
              .filter((el) => el.getBoundingClientRect().top < innerHeight)
              .map((el) => el.decode()),
          )
        })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        const path = (keep ? 'preview/' : '.tmp/') + view + '-' + width + '.png'
        await page.screenshot({ path })
        console.log(path)
      }
      await page.route('**/api/books', (route) => route.fulfill({ json: [] }))
      await page.goto(url)
      await page.getByText('Your shelf is empty').waitFor()
      await snap('empty', width === 375)
      await page.locator('.masthead .primary').click()
      await page.getByLabel('Search Open Library').fill('The')
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await page.locator('.result').first().waitFor()
      await snap('search', width === 430)
      await page.unroute('**/api/books')
      if (width === 1440) library.importBackup(seed)
      await page.reload()
      await page.locator('.book').first().waitFor()
      await snap('library', width === 1440 || width === 375)
      await page.emulateMedia({ colorScheme: 'dark' })
      await snap('library-dark', width === 1440 || width === 375)
      await page.locator('.book').nth(9).click()
      await page.locator('.rating').waitFor()
      await snap('rating', width === 430)
      if (width === 1440) {
        await page.route('**/api/books', (route) =>
          route.fulfill({ json: seed.books.filter((book) => !book.coverId) }),
        )
        await page.reload()
        await page.locator('.fallback').first().waitFor()
        await snap('bindings', true)
      }
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
  library.close()
  rmSync(dir, { recursive: true })
}
