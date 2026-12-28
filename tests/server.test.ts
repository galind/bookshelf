import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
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
