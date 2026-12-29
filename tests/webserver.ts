import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createApp, listen } from '../server/app.ts'
import { Catalog } from '../server/provider-catalog.ts'
import { providerRouter } from '../server/provider.ts'
import { jackets } from '../demo/seed.ts'

mkdirSync('.tmp', { recursive: true })
const dataDir = mkdtempSync('.tmp/e2e-')
const fixtures = jackets()
// Exercise the real catalog queue and normalization without reaching Open Library.
const catalog = new Catalog(async (url) => {
  const title = new URL(String(url)).searchParams.get('q')
  if (title === 'Sunlight') return Response.json({ docs: [{ key: '/works/OL100W', title }] })
  return new Response(null, { status: 503 })
})
fixtures.use('/covers', (_req, res) => res.sendStatus(404))
fixtures.use(providerRouter(dataDir, undefined, catalog))
fixtures.use((_req, res) => res.sendStatus(404))
const runtime = createApp({ dataDir, fixtures })
listen(runtime, 4891)
process.on('exit', () => rmSync(dataDir, { recursive: true, force: true }))
