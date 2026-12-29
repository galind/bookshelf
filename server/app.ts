import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import { resolve } from 'node:path'
import { openLibrary } from './library.ts'
import { providerRouter, cacheCover } from './provider.ts'

type Settings = { dataDir: string; origin?: string; development?: boolean; fixtures?: RequestHandler }
export function createApp({ dataDir, origin, development, fixtures }: Settings) {
  const app = express()
  const trusted = origin ? new URL(origin).origin : undefined
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
    })
    if (!development)
      res.set(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      )
    next()
  })
  app.get('/health', (_req, res) => res.json({ ok: true }))
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const source = req.get('Origin')
    const fetchSite = req.get('Sec-Fetch-Site')
    const expected = trusted ?? req.protocol + '://' + req.get('host')
    if (
      (source && source !== expected) ||
      (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
    ) {
      res.status(403).json({ error: 'Use Bookshelf from its own address.' })
      return
    }
    if (!['GET', 'HEAD', 'DELETE'].includes(req.method) && !req.is('application/json')) {
      res.status(415).json({ error: 'Send JSON data.' })
      return
    }
    next()
  })
  app.use('/api/import', express.json({ limit: '32mb' }))
  app.use('/api', express.json({ limit: '64kb' }))
  const library = openLibrary(dataDir, (id) => cacheCover(dataDir, id))
  app.use('/api', library.router)
  if (fixtures) app.use('/api', fixtures)
  app.use('/api', providerRouter(dataDir, library.hasCover))
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown request.' }))
  if (!development) {
    const dist = resolve(import.meta.dirname, '../dist')
    app.use('/assets', express.static(resolve(dist, 'assets'), { immutable: true, maxAge: '365d' }))
    app.use(express.static(dist))
  }
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) return _next(error)
    const code = error.status === 413 ? 413 : error.status >= 400 && error.status < 500 ? 400 : 500
    res.status(code).json({
      error:
        code === 413
          ? 'This file is too large.'
          : code === 400
            ? 'Check the request format.'
            : 'Bookshelf could not complete that request. Please try again.',
    })
  }
  app.use(errors)
  return { app, library }
}

export function listen(
  { app, library }: ReturnType<typeof createApp>,
  port: number,
  host = '127.0.0.1',
) {
  const server = app.listen(port, host, (error) => {
    if (error) {
      console.error('Cannot start Bookshelf on ' + host + ':' + port, error.message)
      library.close()
      process.exit(1)
    }
    const address = server.address()
    const boundPort = address && typeof address !== 'string' ? address.port : port
    console.log('Bookshelf listening on http://' + host + ':' + boundPort)
  })
  function stop() {
    server.close(() => {
      library.close()
      process.exit(0)
    })
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  return server
}
