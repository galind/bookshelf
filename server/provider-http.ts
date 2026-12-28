export class LookupError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function userAgent(): string {
  const contact = process.env.OPEN_LIBRARY_EMAIL?.trim()
  return (
    'Bookshelf/1.0' +
    (contact && /^[!-~]{1,254}$/.test(contact) && contact.includes('@') ? ' (' + contact + ')' : '')
  )
}

/** Bound both advertised and actual (decompressed, potentially chunked) size. */
export async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new Error('Invalid response length')
  }
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.byteLength
    if (length > maxBytes) throw new Error('Response too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}

/** A small, short-lived memory cache. In-flight requests for the same key share one fetch. */
export class MemoryCache<T> {
  private entries = new Map<string, { timer: NodeJS.Timeout; request: Promise<T> }>()
  private capacity: number
  private ttl: number

  constructor(capacity: number, ttlMs: number) {
    this.capacity = capacity
    this.ttl = ttlMs
  }

  get(key: string, load: () => Promise<T>): Promise<T> {
    const cached = this.entries.get(key)
    if (cached) return cached.request
    if (this.entries.size >= this.capacity) this.remove(this.entries.keys().next().value!)
    const request = load().catch((error: unknown) => {
      if (this.entries.get(key)?.request === request) this.remove(key)
      throw error
    })
    // Drop queries even when the app sits idle for weeks after a session.
    const timer = setTimeout(() => this.entries.delete(key), this.ttl).unref()
    this.entries.set(key, { timer, request })
    return request
  }

  private remove(key: string) {
    clearTimeout(this.entries.get(key)?.timer)
    this.entries.delete(key)
  }
}

export function retryAt(response: Response): number {
  const after = response.headers.get('Retry-After')
  const now = Date.now()
  if (after && /^\d+$/.test(after)) return now + Math.max(1000, Number(after) * 1000)
  return Math.max(now + 1000, Date.parse(after ?? '') || now + 60_000)
}
