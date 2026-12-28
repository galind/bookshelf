import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { MemoryCache, readLimited, retryAt, userAgent } from './provider-http.ts'

const imageLimit = 3 * 1024 * 1024
const pixels = 12_000_000

export function validCoverId(id: number): boolean {
  return Number.isInteger(id) && id > 0 && id < 2_000_000_000
}

// The Covers API redirects older jackets via a ZIP on archive.org and then
// a rotating Internet Archive media node. Only accept that specific route.
function allowedRedirect(url: URL, id: number): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
  const filename = String(id).padStart(10, '0') + '-L.jpg'
  if (url.hostname === 'archive.org') {
    return (
      /^\/download\/l_covers_\d+\/l_covers_\d+_\d+\.zip\/\d+-L\.jpg$/.test(url.pathname) &&
      url.pathname.split('/').at(-1) === filename
    )
  }
  return (
    /^ia\d+\.[a-z]+\.archive\.org$/.test(url.hostname) &&
    url.pathname === '/view_archive.php' &&
    url.searchParams.get('file') === filename &&
    /^\/\d+\/items\/l_covers_\d+\/l_covers_\d+_\d+\.zip$/.test(url.searchParams.get('archive') ?? '')
  )
}

async function jacket(response: Response): Promise<Buffer> {
  const format = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!response.ok || !['image/jpeg', 'image/webp', 'image/png'].includes(format ?? '')) {
    await response.body?.cancel()
    throw new Error('Invalid image response')
  }
  const bytes = await readLimited(response, imageLimit)
  const image = sharp(bytes, { limitInputPixels: pixels, failOn: 'warning' })
  const info = await image.metadata()
  if (
    format !== 'image/' + info.format ||
    info.width < 32 ||
    info.height < 32 ||
    info.width > 6000 ||
    info.height > 6000 ||
    (info.pages ?? 1) !== 1
  ) {
    throw new Error('Invalid cover')
  }
  // Serve re-encoded image pixels only. Discard source metadata and any trailing bytes.
  return image
    .autoOrient()
    .resize({ width: 640, height: 960, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 87 })
    .toBuffer()
}

export class Covers {
  private cache = new MemoryCache<Buffer | null>(64, 5 * 60_000)
  private request: typeof fetch
  private active = 0
  private queue: (() => void)[] = []
  private pausedUntil = 0

  constructor(request = fetch) {
    this.request = request
  }

  async get(dataDir: string, id: number, save: boolean): Promise<Buffer | null> {
    if (!validCoverId(id)) return null
    const dir = join(dataDir, 'covers')
    const path = join(dir, id + '.jpg')
    try {
      return await readFile(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
    }

    const image = await this.cache.get(String(id), () => this.download(id))
    if (image && save) {
      const temp = path + '.' + randomUUID() + '.tmp'
      try {
        await mkdir(dir, { recursive: true })
        await writeFile(temp, image, { flag: 'wx' })
        await rename(temp, path)
      } catch {
        // A cache write error should never block reading or saving a book.
        await rm(temp, { force: true }).catch(() => undefined)
      }
    }
    return image
  }

  private async download(id: number): Promise<Buffer | null> {
    if (this.active >= 4) {
      if (this.queue.length >= 32) throw new Error('Cover queue full')
      await new Promise<void>((resolve) => this.queue.push(resolve))
    } else {
      this.active++
    }
    try {
      if (Date.now() < this.pausedUntil) return null
      const signal = AbortSignal.timeout(10_000)
      let url = new URL('https://covers.openlibrary.org/b/id/' + id + '-L.jpg?default=false')
      for (let hop = 0; hop <= 4; hop++) {
        const response = await this.request(url, {
          signal,
          redirect: 'manual',
          headers: { 'User-Agent': userAgent(), Accept: 'image/jpeg,image/png,image/webp' },
        })
        if (response.status === 403 || response.status === 429) this.pausedUntil = retryAt(response)
        const location = response.headers.get('location')
        if (location && [301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel()
          url = new URL(location, url)
          if (!allowedRedirect(url, id)) return null
        } else {
          return await jacket(response)
        }
      }
      return null
    } catch {
      return null
    } finally {
      const next = this.queue.shift()
      if (next) next()
      else this.active--
    }
  }
}
