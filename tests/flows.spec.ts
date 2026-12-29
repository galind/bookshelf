import { expect, test, type Page, type Locator } from '@playwright/test'
import { emptyMetadata, labels, type Book, type Status, type SearchResult } from '../shared/model.ts'
import { seed } from '../demo/seed.ts'

const errors = new Set<string>()
function button(root: Page | Locator, name: string) {
  return root.getByRole('button', { name, exact: true })
}
function modal(page: Page) {
  return page.getByRole('dialog').last()
}
const contents = (page: Page) => page.request.get('/api/books').then((r) => r.json() as Promise<Book[]>)
async function close(page: Page) {
  await button(modal(page), 'Close').click()
  await expect(page.locator('dialog')).toHaveCount(0)
}
async function status(page: Page, locator: Locator, change: Status) {
  await locator.click()
  await button(page.locator('.popup:visible'), labels[change]).click()
}
async function start(page: Page) {
  await page.goto('/')
  await expect(page.getByText('Loading library…')).toHaveCount(0)
}
test.beforeEach(async ({ page }) => {
  errors.clear()
  page.on('pageerror', (e) => errors.add(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.add(m.text())
  })
  for (const book of await contents(page)) await page.request.delete('/api/books/' + book.id)
})
test.afterEach(async ({ page }) => {
  expect([...errors]).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
test('title-only offline add, edit, reload, failed save and guarded removal', async ({
  page,
  isMobile,
}) => {
  await start(page)
  await button(page, isMobile ? 'Add book' : 'Add your first book').click()
  const query = page.getByRole('searchbox', { name: 'Search Open Library' })
  await expect(query).toBeFocused()
  await query.fill('Night Letters')
  await query.press('Enter')
  await expect(page.getByRole('alert')).toContainText('unavailable')
  await button(page, 'Add manually').click()
  await expect(modal(page).getByLabel('Title')).toHaveValue('Night Letters')
  await button(modal(page), 'Add book').click()
  await expect(page.locator('dialog')).toHaveCount(0)
  await button(page, 'Open Night Letters Unknown author').click()
  await button(page, 'Edit details').click()
  await modal(page).getByLabel('Author').fill('Josep Pla')
  await page.route('**/api/books/*', (r) => r.fulfill({ status: 503, json: { error: 'Save failed' } }), {
    times: 1,
  })
  await button(page, 'Save changes').click()
  await expect(page.getByRole('alert')).toContainText('Save failed')
  expect((await contents(page))[0].author).toBe('')
  await button(page, 'Save changes').click()
  await expect(modal(page)).toContainText('Josep Pla')
  await close(page)
  await page.reload()
  await expect(page.locator('.description')).toContainText('Josep Pla')
  await button(page, 'Open Night Letters Josep Pla').click()
  await button(page, 'Remove book').click()
  await button(page, 'Cancel').click()
  await expect(modal(page).getByRole('heading').first()).toHaveText('Book details')
  await button(page, 'Remove book').click()
  await button(modal(page), 'Remove book').click()
  await expect(page.getByText('Your shelf is empty')).toBeVisible()
})
test('all statuses, undo a move, resume a dropped book and rate in half steps', async ({
  page,
  isMobile,
}) => {
  await page.request.post('/api/books', { data: { title: 'The Waves' } })
  await start(page)
  if (isMobile) await page.locator('.mobile-filter').tap()
  await page.getByRole('button', { name: /^Want to read 1/ }).click()
  const picker = page.locator('.books .picker')
  await status(page, picker, 'reading')
  await expect(page.getByText('No books here yet')).toBeVisible()
  await button(page, 'Undo').click()
  await expect(picker).toContainText('Want to read')
  await button(page, 'Open The Waves Unknown author').click()
  for (const state of ['reading', 'dnf', 'reading', 'finished'] as const) {
    const select = modal(page).locator('.picker')
    await status(page, select, state)
    await expect(select).toContainText(labels[state])
  }
  expect((await contents(page))[0].rating).toBeNull()
  const value = modal(page).locator('.rating strong')
  const rated = async (n: number | null) => {
    await expect(value).toHaveText(n === null ? 'Unrated' : n + ' / 5')
    expect((await contents(page))[0].rating).toBe(n === null ? null : 2 * n)
  }
  const action = async (name: string) => {
    const target = button(modal(page), name)
    if (isMobile) await target.tap()
    else await target.press('Enter')
  }
  await action('Set 0 stars')
  await rated(0)
  await close(page)
  await page.reload()
  await expect(button(page, '0 stars')).toBeVisible()
  await button(page, 'Open The Waves Unknown author').click()
  await action('Increase by half a star')
  await rated(0.5)
  await action('Rate 4 stars')
  await action('Decrease by half a star')
  await rated(3.5)
  await action('Rate 5 stars')
  await rated(5)
  await action('Clear rating')
  await rated(null)
  await close(page)
  await page.reload()
  await expect(picker).toBeVisible()
  await expect(page.locator('.score')).toHaveCount(0)
  await button(page, 'Open The Waves Unknown author').click()
  if (!isMobile) {
    const star = button(page, 'Rate 4 stars')
    await star.hover({ position: { x: 12, y: 18 } })
    await expect(value).toHaveText('3.5 / 5')
    await star.click({ position: { x: 12, y: 18 } })
    await rated(3.5)
    await star.press('ArrowRight')
    await rated(4)
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog')).toHaveCount(0)
})

const catalan: SearchResult = {
  ...emptyMetadata,
  title: 'La plaça del Diamant',
  author: 'Mercè Rodoreda',
  editionCount: 3,
  workId: 'OL31W',
  editionId: 'OL37M',
  year: '1962',
  language: 'Catalan',
}
const translation: SearchResult = {
  ...catalan,
  title: 'La plaza del Diamante',
  editionId: 'OL39M',
  language: 'Spanish',
  author: '',
  year: '1970',
}
const fox: SearchResult = {
  ...emptyMetadata,
  title: 'Fantastic Mr. Fox',
  author: 'Roald Dahl',
  isbn: '9780140328721',
  editionId: 'OL1M',
  editionCount: 1,
}
test('bookshop search, multiple adds, edition change, duplicate, stale and invalid responses', async ({
  page,
  isMobile,
}) => {
  let stale: () => void = () => {}
  const wait = new Promise<void>((resolve) => {
    stale = resolve
  })
  await page.route('**/api/search?*', async (r) => {
    const term = new URL(r.request().url()).searchParams.get('q')
    if (term === 'plaç') {
      await wait
      return r.fulfill({ json: [fox] })
    }
    if (term === 'delay') return r.fulfill({ status: 504, json: { error: 'Search timed out.' } })
    if (term === 'busy') return r.fulfill({ status: 429, json: { error: 'Try later.' } })
    return r.fulfill({
      json: term === 'Mercè Rodoreda' ? [catalan, fox] : term === '978-0-14-032872-1' ? [fox] : [],
    })
  })
  await page.route('**/api/editions/OL31W', (r) => r.fulfill({ json: [catalan, translation] }))
  await start(page)
  await button(page, 'Add book').click()
  const query = page.getByRole('searchbox', { name: 'Search Open Library' })
  const loading = page.waitForRequest('**/api/search?*')
  await query.fill('plaç')
  await query.press('Enter')
  await loading
  await query.pressSequentially('a')
  await query.fill('Mercè Rodoreda')
  await button(modal(page), 'Search').click()
  const add = button(page, 'Add La plaça del Diamant to Want to read')
  await expect(add).toBeVisible()
  stale()
  await button(page, 'Other editions').click()
  await expect(modal(page)).toContainText('Spanish')
  await page.goBack()
  await expect(add).toBeVisible()
  if (isMobile) await add.tap()
  else await add.press('Enter')
  await expect(page.locator('.toast')).toContainText('Want to read')
  await expect(page.locator('dialog')).toHaveCount(0)
  await button(page, 'Add book').click()
  await query.fill('Mercè Rodoreda')
  await query.press('Enter')
  await status(page, button(page, 'Choose status for Fantastic Mr. Fox'), 'dnf')
  await expect(page.locator('.toast')).toContainText('Did not finish')
  await button(page, 'Undo').click()
  await expect(page.locator('.toast')).toContainText('undone')
  await expect(page.locator('dialog')).toHaveCount(0)
  await button(page, 'Add book').click()
  await query.fill('978-0-14-032872-1')
  await button(page, 'Add Fantastic Mr. Fox to Want to read').dblclick()
  await expect.poll(async () => (await contents(page)).length).toBe(2)
  await expect(page.locator('dialog')).toHaveCount(0)
  await button(page, 'Add book').click()
  await query.fill('978-0-14-032872-1')
  await expect(page.locator('.result .saved')).toContainText('In library')
  for (const [text, expected] of [
    ['9780140328720', 'Check the ISBN'],
    ['busy', 'Try later'],
    ['delay', 'timed out'],
    ['zzz', 'No online results'],
  ]) {
    await query.fill(text)
    if (!text.startsWith('978')) await query.press('Enter')
    await expect(modal(page)).toContainText(expected)
  }
  await close(page)
  await button(page, 'Open La plaça del Diamant Mercè Rodoreda').click()
  await button(page, 'Rate 3 stars').click()
  await button(page, 'Change edition').click()
  await button(page, 'Use edition').click()
  await expect(modal(page)).toContainText('La plaza del Diamante')
  await expect(modal(page)).toContainText('Mercè Rodoreda')
  await expect(modal(page).locator('.rating strong')).toHaveText('3 / 5')
  await close(page)
})
test('local search stays private, scroll and filters survive details in the recent grid', async ({
  page,
  isMobile,
}) => {
  const online: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/search')) online.push(req.url())
  })
  await page.request.post('/api/import', { data: seed })
  await page.request.post('/api/books', {
    data: {
      ...emptyMetadata,
      title: 'Extremelylongtitle'.repeat(30),
      author: 'Editor and coauthor '.repeat(30),
      isbn: fox.isbn,
    },
  })
  await start(page)
  const search = page.getByRole('searchbox', { name: 'Search library' })
  await search.fill('merce placa')
  await expect(page.locator('.book')).toHaveCount(1)
  await search.fill('0-14-032872-6')
  await expect(page.locator('.book')).toHaveCount(1)
  await search.fill('unmatched')
  await expect(page.getByText('No matching books')).toBeVisible()
  await search.fill('')
  const cards = page.locator('.books li')
  await expect(cards.first()).toContainText('Extremelylongtitle')
  await expect(button(page, '0 stars')).toBeVisible()
  await expect(button(page, 'List view')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Sort by/ })).toHaveCount(0)
  if (isMobile) await page.locator('.mobile-filter').tap()
  await page.getByRole('button', { name: /^Finished 7/ }).click()
  await expect(cards).toHaveCount(7)
  const last = cards.last().locator('.book')
  await last.scrollIntoViewIfNeeded()
  const old = await page.evaluate(() => scrollY)
  await last.click()
  await close(page)
  await expect(cards).toHaveCount(7)
  expect(Math.abs((await page.evaluate(() => scrollY)) - old)).toBeLessThan(3)
  expect(online).toEqual([])
})
test('back and forward during a delayed manual add keep the current dialog and page', async ({
  page,
}) => {
  await start(page)
  await button(page, 'Add book').click()
  await page.goBack()
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.goForward()
  await expect(modal(page)).toContainText('Add manually')
  await close(page)
  await button(page, 'Add book').click()
  await button(page, 'Add manually').click()
  await modal(page).getByLabel('Title').fill('Long story')
  let finish: () => void = () => {}
  const wait = new Promise<void>((resolve) => {
    finish = resolve
  })
  await page.route('**/api/books', async (r) => {
    await wait
    return r.continue()
  })
  const request = page.waitForRequest('**/api/books')
  await button(modal(page), 'Add book').click()
  await request
  await page.goBack()
  await expect(page.locator('dialog')).toHaveCount(1)
  finish()
  await expect(modal(page)).toContainText('Long story added')
  await close(page)
  await expect(button(page, 'Open Long story Unknown author')).toBeVisible()
})
async function upload(page: Page, value: unknown) {
  await page.getByLabel('Bookshelf export').setInputFiles({
    name: 'books.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(value)),
  })
  await button(page, 'Import books').click()
}
test('closing settings mid-import keeps writes locked through the shelf refresh', async ({ page }) => {
  await page.request.post('/api/books', { data: { title: 'Existing book' } })
  await start(page)
  await button(page, 'Library settings').click()
  const importing = Promise.withResolvers<void>()
  const refreshing = Promise.withResolvers<void>()
  await page.route('**/api/import', async (route) => {
    await importing.promise
    await route.continue()
  })
  await page.route('**/api/books', async (route) => {
    await refreshing.promise
    await route.continue()
  })
  const picker = button(page, 'Change status of Existing book, Want to read')
  const request = page.waitForRequest('**/api/import')
  await upload(page, seed)
  await request
  await close(page)
  await expect(picker).toBeDisabled()
  const refresh = page.waitForRequest('**/api/books')
  importing.resolve()
  await refresh
  await expect(picker).toBeDisabled()
  refreshing.resolve()
  await expect(page.locator('.book')).toHaveCount(seed.books.length + 1)
  await expect(picker).toBeEnabled()
})
test('JSON import, duplicates, malformed input, download and zero rating', async ({ page }) => {
  await start(page)
  await button(page, 'Library settings').click()
  await upload(page, seed)
  await expect(page.getByRole('status')).toContainText('18 imported')
  await button(page, 'Import books').click()
  await expect(page.getByRole('status')).toContainText('18 duplicates')
  await upload(page, { version: 1, books: [...seed.books, { rating: 1.75 }] })
  await expect(page.getByRole('alert')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByText('Export JSON').click()
  const stream = await (await download).createReadStream()
  const { json } = await import('node:stream/consumers')
  expect(await json(stream)).toEqual(seed)
  await close(page)
  await expect(button(page, '0 stars')).toBeVisible()
})
test('scanner is opt-in and handles permission denial without blocking typed search', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          document.body.dataset.camera = 'asked'
          throw new DOMException('Denied', 'NotAllowedError')
        },
      },
    })
  })
  await start(page)
  await button(page, 'Add book').click()
  await expect(page.locator('body')).not.toHaveAttribute('data-camera')
  await button(page, 'Scan ISBN').click()
  await expect(page.getByRole('alert')).toContainText('denied')
  await button(page, 'Enter ISBN').click()
  await expect(page.getByRole('searchbox', { name: 'Search Open Library' })).toBeFocused()
  await button(page, 'Add manually').click()
  await expect(modal(page).getByLabel('Title')).toBeVisible()
})

test('camera frame decodes a real EAN locally and stops before showing a match', async ({ page }) => {
  const { default: barcode } = await import('jsbarcode')
  const pattern = { encodings: [] as { data: string }[] }
  barcode(pattern, fox.isbn, { format: 'EAN13', displayValue: false })
  const bits = pattern.encodings.map((e) => e.data).join('')
  await page.addInitScript((code) => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          const canvas = document.createElement('canvas')
          canvas.width = 640
          canvas.height = 360
          const context = canvas.getContext('2d')!
          const stream = canvas.captureStream(12)
          const track = stream.getVideoTracks()[0]
          const timer = setInterval(() => {
            context.fillStyle = 'white'
            context.fillRect(0, 0, 640, 360)
            context.fillStyle = 'black'
            for (let i = 0; i < code.length; i++)
              if (code[i] === '1') context.fillRect(82 + i * 5, 95, 5, 170)
            document.body.dataset.stream = track.readyState
            if (track.readyState === 'ended') clearInterval(timer)
          }, 80)
          return stream
        },
      },
    })
  }, bits)
  await page.route('**/api/search?q=' + fox.isbn, (r) => r.fulfill({ json: [fox] }))
  await start(page)
  await button(page, 'Add book').click()
  await button(page, 'Scan ISBN').click()
  await expect(button(page, 'Add Fantastic Mr. Fox to Want to read')).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-stream', 'ended')
  expect(await contents(page)).toHaveLength(0)
})
test('keyboard ISBN correction, long titles, missing cover fallback and metadata recovery', async ({
  page,
}) => {
  await start(page)
  await button(page, 'Add book').click()
  await button(page, 'Add manually').click()
  const title = 'Stars '.repeat(165).trim()
  await modal(page).getByLabel('Title').fill(title)
  await page.getByText('Edition details').click()
  const isbn = modal(page).getByLabel('ISBN')
  await isbn.fill('9780140328720')
  await button(modal(page), 'Add book').click()
  await expect(page.getByRole('alert')).toContainText('Check the ISBN')
  await isbn.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Backspace')
  await expect(isbn).toBeFocused()
  await page.keyboard.press('1')
  await expect(isbn).toHaveValue(fox.isbn)
  await button(modal(page), 'Add book').click()
  await expect(page.locator('.toast')).toContainText('Want to read')
  await page.locator('.book').click()
  await expect(modal(page).locator('h3')).toHaveText(title)
  await page.route('**/api/search?*', (r) => r.fulfill({ json: [{ ...fox, coverId: 2000000004 }] }))
  await button(page, 'Find edition').click()
  await button(page, 'Use edition').click()
  await expect(modal(page).locator('.cover img')).toBeVisible()
  await close(page)
  await page.route('**/api/covers/*', (r) => r.fulfill({ status: 404 }))
  await page.reload()
  await expect(page.locator('.fallback')).toBeVisible()
})
test('a fuzzy match asks before saving a distinct edition, concurrent identical adds stay unique', async ({
  page,
  context,
}) => {
  const second = await context.newPage()
  await context.route('**/api/search?*', (r) => r.fulfill({ json: [fox] }))
  const prepare = async (p: Page) => {
    await start(p)
    await button(p, 'Add book').click()
    await p.getByRole('searchbox', { name: 'Search Open Library' }).fill('fox')
    await button(modal(p), 'Search').click()
    await expect(button(p, 'Add Fantastic Mr. Fox to Want to read')).toBeVisible()
  }
  await Promise.all([prepare(page), prepare(second)])
  await Promise.all(
    [page, second].map((p) => button(p, 'Add Fantastic Mr. Fox to Want to read').click()),
  )
  await Promise.all(
    [page, second].map((p) => expect(p.locator('.toast')).toContainText(/added|already/)),
  )
  for (const p of [page, second]) {
    if (await p.locator('.toast.error').count()) {
      await expect(p.locator('.result .saved')).toBeVisible()
      await close(p)
    } else await expect(p.locator('dialog')).toHaveCount(0)
  }
  await second.close()
  expect(await contents(page)).toHaveLength(1)
  await page.route('**/api/search?*', (r) =>
    r.fulfill({ json: [{ ...fox, editionId: 'OL5M', isbn: '' }] }),
  )
  await button(page, 'Add book').click()
  await page.getByRole('searchbox', { name: 'Search Open Library' }).fill('Fox Dahl')
  await button(modal(page), 'Search').click()
  await button(page, 'Add Fantastic Mr. Fox to Want to read').click()
  expect(await contents(page)).toHaveLength(1)
  await button(page, 'Save separately to Want to read').click()
  await expect(page.locator('dialog')).toHaveCount(0)
  expect(await contents(page)).toHaveLength(2)
})

test('large library renders in batches and instantly finds a title outside the rendered set', async ({
  page,
}) => {
  const books = Array.from({ length: 2500 }, (_, i) => ({
    ...seed.books[0],
    id: crypto.randomUUID(),
    createdAt: new Date(Date.UTC(2025, 0, 1) - i * 1000).toISOString(),
    title: 'Collection ' + i,
    coverId: null,
  }))
  const bulk = await page.request.post('/api/import', { data: { version: 1, books } })
  expect((await bulk.json()).imported).toBe(2500)
  await start(page)
  await expect(page.locator('.book')).toHaveCount(60)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(page.locator('.book')).toHaveCount(120)
  await page.getByRole('searchbox', { name: 'Search library' }).fill('Collection 2499')
  await expect(page.locator('.description strong')).toHaveText('Collection 2499')
  await page.locator('.book').click()
  await expect(modal(page).locator('h3')).toHaveText('Collection 2499')
})
test('system theme changes keep the shelf and open search intact', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.request.post('/api/import', { data: seed })
  await start(page)
  const root = page.locator('html')
  await expect(root).toHaveCSS('background-color', 'rgb(252, 250, 246)')
  const local = page.getByRole('searchbox', { name: 'Search library' })
  await local.fill('Gatsby')
  await button(page, 'Add book').click()
  const lookup = modal(page).getByRole('searchbox')
  await lookup.fill('Night Letters')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(root).toHaveCSS('background-color', 'rgb(27, 25, 24)')
  await expect(modal(page)).toHaveCSS('background-color', 'rgb(27, 25, 24)')
  await expect(lookup).toHaveValue('Night Letters')
  await close(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(root).toHaveCSS('background-color', 'rgb(252, 250, 246)')
  await expect(local).toHaveValue('Gatsby')
  await expect(page.locator('.book')).toHaveCount(1)
})

test('accessible controls on empty, library, detail, edit and add screens', async ({ page }) => {
  const { AxeBuilder } = await import('@axe-core/playwright')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const check = async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      const report = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze()
      expect(report.violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary])).toEqual(
        [],
      )
    }
  }
  await start(page)
  await expect(page.getByText('Your shelf is empty')).toBeVisible()
  await check()
  await page.request.post('/api/import', { data: seed })
  await page.reload()
  await expect(page.locator('.book')).toHaveCount(18)
  await check()
  await page.locator('.book').first().click()
  await check()
  await button(page, 'Edit details').click()
  await check()
  await close(page)
  await button(page, 'Add book').click()
  await check()
})

test('retry after a lost reply opens the current book without offering destructive Undo', async ({
  page,
}) => {
  await start(page)
  await button(page, 'Add book').click()
  await button(modal(page), 'Add manually').click()
  await modal(page).getByLabel('Title').fill('Lost signal')
  await page.route(
    '**/api/books',
    async (route) => {
      const response = await route.fetch()
      expect(response.status()).toBe(201)
      await route.abort()
    },
    { times: 1 },
  )
  await button(modal(page), 'Add book').click()
  await expect(page.getByRole('alert')).toContainText('Could not reach')
  const [book] = await contents(page)
  const revised = await page.request.patch('/api/books/' + book.id, {
    data: { title: 'Revised', status: 'finished', rating: 9 },
    headers: { 'X-Book-Updated-At': book.updatedAt },
  })
  expect(revised.ok()).toBe(true)
  await button(modal(page), 'Add book').click()
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(button(page, 'Undo')).toHaveCount(0)
  await expect(page.locator('.toast')).toContainText('Finished')
  await button(page, 'Open').click()
  await expect(modal(page)).toContainText('Revised')
  expect(await contents(page)).toEqual([await revised.json()])
})

test('text search waits for submission even if typing pauses between letters', async ({ page }) => {
  const queries: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/search') queries.push(url.searchParams.get('q')!)
  })
  await page.request.post('/api/books', { data: { title: 'Lighthouse' } })
  await start(page)
  const local = page.getByRole('searchbox', { name: 'Search library' })
  await local.fill('Lighthouse')
  await button(page, 'Add book').click()
  const query = page.getByRole('searchbox', { name: 'Search Open Library' })
  await page.clock.install()
  for (const fragment of ['Su', 'Sun', 'Sunl', 'Sunli', 'Sunlig', 'Sunligh', 'Sunlight']) {
    await query.fill(fragment)
    await page.clock.fastForward(465)
  }
  await query.press('Enter')
  await expect(page.locator('.result')).toBeVisible()
  expect(queries).toEqual(['Sunlight'])
  await expect(modal(page)).toContainText('No specific edition')
  await button(modal(page), 'Add Sunlight to Want to read').click()
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(local).toHaveValue('Lighthouse')
  await expect(page.locator('.toast')).toContainText('Hidden by filter')
  await expect(page.locator('.book')).toHaveCount(1)
  await button(page, 'Undo').click()
  await expect(page.locator('.toast')).toContainText('undone')
  expect((await contents(page)).map((b) => b.title)).toEqual(['Lighthouse'])
})

test('a stale editor keeps the draft until reload and then saves the new revision in place', async ({
  page,
}) => {
  const book = await (await page.request.post('/api/books', { data: { title: 'Original' } })).json()
  await start(page)
  await page.locator('.book').click()
  await button(page, 'Edit details').click()
  const author = modal(page).getByLabel('Author')
  await author.fill('Draft')
  await page.request.patch('/api/books/' + book.id, { data: { author: 'Other author', rating: 3 } })
  await button(page, 'Save changes').click()
  await expect(page.getByRole('alert')).toContainText('changed elsewhere. Reloading discards your draft')
  await expect(button(modal(page), 'Open')).toHaveCount(0)
  await expect(author).toHaveValue('Draft')
  await button(page, 'Reload book').click()
  await expect(page.locator('dialog')).toHaveCount(2)
  await expect(author).toHaveValue('Other author')
  await author.fill('Final author')
  await button(page, 'Save changes').click()
  await expect(page.locator('dialog')).toHaveCount(1)
  expect((await contents(page))[0]).toMatchObject({ author: 'Final author', rating: 3 })
})

test('a work without an edition cannot overwrite saved metadata', async ({ page }) => {
  const saved = await (
    await page.request.post('/api/books', {
      data: { title: 'Saved', isbn: fox.isbn, publisher: 'My publisher', year: '2000', rating: 7 },
    })
  ).json()
  await page.route('**/api/search?*', (r) =>
    r.fulfill({ json: [{ ...catalan, editionId: '', editionCount: 1 }] }),
  )
  await page.route('**/api/editions/OL31W', (r) => r.fulfill({ json: [translation] }))
  await start(page)
  await page.locator('.book').click()
  await button(page, 'Find edition').click()
  await expect(page.locator('.result')).toBeVisible()
  await expect(button(modal(page), 'Use edition')).toHaveCount(0)
  await button(modal(page), 'Choose edition').click()
  await expect(button(modal(page), 'Use edition')).toBeVisible()
  expect(await contents(page)).toEqual([saved])
  await button(modal(page), 'Use edition').click()
  await expect(page.locator('dialog')).toHaveCount(1)
  expect((await contents(page))[0]).toMatchObject({
    id: saved.id,
    editionId: translation.editionId,
    rating: 7,
  })
  // Escape a wrong work or a short list by looking up an ISBN on the same book.
  await page.route('**/api/search?*', (r) => r.fulfill({ json: [fox] }))
  await button(page, 'Change edition').click()
  await modal(page).getByRole('searchbox').fill(fox.isbn)
  await button(modal(page), 'Use edition').click()
  await expect(page.locator('dialog')).toHaveCount(1)
  expect(await contents(page)).toEqual([
    expect.objectContaining({ id: saved.id, editionId: fox.editionId, isbn: fox.isbn, rating: 7 }),
  ])
})

test('equivalent ISBN edits preserve the link and a different ISBN unlinks the old work', async ({
  page,
}) => {
  await page.request.post('/api/books', {
    data: {
      title: fox.title,
      editionId: fox.editionId,
      workId: 'OL31W',
      isbn: fox.isbn,
      coverId: 2000000001,
      rating: 0,
    },
  })
  await start(page)
  await page.locator('.book').click()
  for (const isbn of ['0140328726', '9780306406157']) {
    await button(page, 'Edit details').click()
    await modal(page).getByLabel('ISBN').fill(isbn)
    await button(modal(page), 'Save changes').click()
    await expect(page.locator('dialog')).toHaveCount(1)
    const same = isbn.length === 10
    expect((await contents(page))[0]).toMatchObject({
      isbn,
      editionId: same ? fox.editionId : '',
      workId: same ? 'OL31W' : '',
      rating: 0,
      coverId: 2000000001,
    })
  }
  await expect(button(page, 'Find edition')).toBeVisible()
})
