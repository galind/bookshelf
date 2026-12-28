import { existsSync, writeFileSync, rmSync, watchFile, readFileSync } from 'node:fs'
import { createApp, listen } from '../server/app.ts'
import { jackets, seed } from '../demo/seed.ts'

const dataDir = '.demo'
const first = !existsSync(dataDir + '/bookshelf.sqlite')
const runtime = createApp({ dataDir, fixtures: jackets() })
if (first) runtime.library.importBackup(seed)
console.log('Preview library only · isolated in .demo/')
const server = listen(runtime, Number(process.env.DEMO_PORT || 4173))
server.once('listening', () => {
  // Removing the local marker stops only this preview. No shutdown endpoint
  // or signals to another process are needed.
  const marker = dataDir + '/server.pid'
  const own = () => existsSync(marker) && readFileSync(marker, 'utf8') === String(process.pid)
  writeFileSync(marker, String(process.pid))
  watchFile(marker, { interval: 500, persistent: false }, () => {
    if (!own()) process.emit('SIGTERM', 'SIGTERM')
  })
  process.once('exit', () => {
    if (own()) rmSync(marker, { force: true })
  })
})
