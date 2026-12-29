import { Router, type Response } from 'express'
import { Catalog } from './provider-catalog.ts'
import { LookupError } from './provider-http.ts'
import { Covers } from './covers.ts'
import { isProviderCoverId } from '../shared/metadata.ts'

const covers = new Covers()

export function cacheCover(dataDir: string, coverId: number) {
  return covers.get(dataDir, coverId, true)
}

async function lookup(res: Response, request: Promise<unknown>) {
  res.set('Cache-Control', 'no-store')
  try {
    res.json(await request)
  } catch (error) {
    if (error instanceof LookupError) {
      res.status(error.status).json({ error: error.message })
    } else {
      res.status(502).json({ error: 'Open Library is unavailable. Try again or add manually.' })
    }
  }
}

export function providerRouter(
  dataDir: string,
  hasCover: (id: number) => boolean = () => false,
  catalog = new Catalog(),
  images = covers,
): Router {
  const router = Router()
  router.get('/search', (req, res) => lookup(res, catalog.search(req.query.q)))
  router.get('/editions/:workId', (req, res) => lookup(res, catalog.editions(req.params.workId)))
  router.get('/covers/:coverId', async (req, res) => {
    const id = Number(req.params.coverId)
    if (!isProviderCoverId(id) || String(id) !== req.params.coverId) {
      res.status(400).json({ error: 'Invalid cover ID.' })
      return
    }
    const saved = hasCover(id)
    const image = await images.get(dataDir, id, saved).catch(() => null)
    if (!image) {
      res.status(404).json({ error: 'Cover unavailable.' })
      return
    }
    res
      .set('Cache-Control', saved ? 'private, max-age=86400' : 'no-store')
      .type('jpeg')
      .send(image)
  })
  return router
}
