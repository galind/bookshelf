import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createApp } from '../server/app.ts'

for (const origin of [undefined, 'https://books.example.internal']) {
  test(
    'Same-origin API, request size, JSON parsing and production errors ' +
      (origin ? 'behind proxy' : 'on loopback'),
    async (t) => {
      mkdirSync('.tmp', { recursive: true })
      const dataDir = mkdtempSync('.tmp/security-')
      const { app, library } = createApp({ dataDir, origin })
      const server = app.listen(0, '127.0.0.1')
      t.after(async () => {
        server.close()
        await once(server, 'close')
        library.close()
        rmSync(dataDir, { recursive: true })
      })
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('No local server address.')
      const base = 'http://127.0.0.1:' + address.port
      const health = await fetch(base + '/health')
      assert.deepEqual(await health.json(), { ok: true })
      assert.match(health.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
      assert.equal(health.headers.get('x-powered-by'), null)
      const source = origin ?? base
      const url = base + '/api/books'
      const body = JSON.stringify({ title: 'Synthetic story' })
      const post = (headers: Record<string, string>, payload = body) =>
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: payload,
        })
      for (const bad of ['https://unrelated.invalid', 'null', source + '.invalid']) {
        assert.equal((await post({ Origin: bad })).status, 403)
      }
      assert.equal((await post({ 'Content-Type': 'text/plain' })).status, 415)
      const bad = await post({}, '{bad data')
      assert.equal(bad.status, 400)
      assert.doesNotMatch(await bad.text(), /bad data|\.ts|node_modules|Users/)
      assert.equal((await post({}, JSON.stringify({ title: 'x'.repeat(70000) }))).status, 413)
      assert.equal((await post({ Origin: source })).status, 201)
      const response = await fetch(url)
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
      assert.equal(response.headers.get('access-control-allow-origin'), null)
      const books = await response.json()
      assert.equal(books.length, 1)
      assert.equal(
        (
          await fetch(url + '/' + books[0].id, {
            method: 'DELETE',
            headers: { Origin: 'https://elsewhere.invalid' },
          })
        ).status,
        403,
      )
      assert.equal(library.exportBackup().books.length, 1)
    },
  )
}

test('the production entry point fails visibly when the requested address is taken', async (t) => {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync('.tmp/bind-')
  const occupied = createServer().listen(0, '127.0.0.1')
  t.after(() => {
    occupied.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await once(occupied, 'listening')
  const addr = occupied.address()
  assert(addr && typeof addr !== 'string')
  const child = spawnSync(process.execPath, ['server/main.ts'], {
    env: { HOST: '127.0.0.1', PORT: String(addr.port), DATA_DIR: dir },
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(child.error)
  assert.equal(child.status, 1)
  assert.doesNotMatch(child.stdout, /listening/)
  assert.match(child.stderr, /EADDRINUSE/)
  assert.ok(child.stderr.includes('127.0.0.1:' + addr.port))
})
