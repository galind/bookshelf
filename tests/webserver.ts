import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createApp, listen } from '../server/app.ts'
import { jackets } from '../demo/seed.ts'

mkdirSync('.tmp', { recursive: true })
const dataDir = mkdtempSync('.tmp/e2e-')
const fixtures = jackets()
fixtures.use((_req, res) => res.status(503).json({ error: 'Provider unavailable in test mode.' }))
const runtime = createApp({ dataDir, fixtures })
listen(runtime, 4891)
process.on('exit', () => rmSync(dataDir, { recursive: true, force: true }))
