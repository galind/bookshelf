import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { repository } from './version.ts'

const mediaTypes = [
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.docker.distribution.manifest.v2+json',
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.oci.image.manifest.v1+json',
]

export function digest(value: string) {
  assert.match(value, /^sha256:[a-f0-9]{64}$/, 'Invalid image digest')
  return value
}

type Manifest = {
  schemaVersion: number
  mediaType: string
  config?: { digest: string }
  manifests?: { digest: string; platform: { os: string; architecture: string } }[]
}
type Config = { os: string; architecture: string; config: { Labels: Record<string, string> } }

// Read the public package as an anonymous client, independently of Docker's
// write credentials. Only a registry MANIFEST_UNKNOWN means a tag is free.
export async function registry(request: typeof fetch) {
  const base = 'https://ghcr.io'
  const auth = await request(base + '/token?service=ghcr.io&scope=repository:' + repository + ':pull', {
    signal: AbortSignal.timeout(15000),
  })
  assert(auth.ok, 'Cannot get public GHCR pull token (HTTP ' + auth.status + ')')
  const { token } = await auth.json()
  assert(typeof token === 'string' && token.length, 'Missing public GHCR pull token')
  async function get(path: string) {
    return request(base + '/v2/' + repository + '/' + path, {
      headers: { authorization: 'Bearer ' + token, accept: mediaTypes.join(', ') },
      signal: AbortSignal.timeout(20000),
    })
  }
  async function verified(response: Response, expected: string) {
    const bytes = await response.bytes()
    assert.equal(
      'sha256:' + createHash('sha256').update(bytes).digest('hex'),
      digest(expected),
      'Registry content does not match ' + expected,
    )
    return JSON.parse(new TextDecoder().decode(bytes))
  }
  async function manifest(ref: string) {
    const response = await get('manifests/' + ref)
    if (response.status === 404 && !ref.includes(':')) {
      const body = await response.json().catch(() => null)
      if (body?.errors?.length === 1 && body.errors[0].code === 'MANIFEST_UNKNOWN') return null
    }
    assert(response.ok, 'GHCR lookup failed for ' + ref + ' (HTTP ' + response.status + ')')
    const hash = digest(response.headers.get('docker-content-digest') ?? '')
    if (ref.includes(':')) assert.equal(hash, ref, 'Unexpected digest for ' + ref)
    const data: Manifest = await verified(response, hash)
    assert(
      data.schemaVersion === 2 && mediaTypes.includes(data.mediaType),
      'Unsupported manifest for ' + ref,
    )
    return { ...data, digest: hash }
  }
  async function config(hash: string): Promise<Config> {
    const response = await get('blobs/' + digest(hash))
    assert(response.ok, 'GHCR config lookup failed for ' + hash + ' (HTTP ' + response.status + ')')
    return verified(response, hash)
  }
  return { manifest, config }
}
export type Registry = Awaited<ReturnType<typeof registry>>
