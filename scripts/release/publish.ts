import assert from 'node:assert/strict'
import { type Registry, digest } from './registry.ts'
import { image, olderThan } from './version.ts'

const arches = ['amd64', 'arm64'] as const
type Arch = (typeof arches)[number]
type Release = { version: string; revision: string }
type Native = { digest: string; config: string }
type Index = NonNullable<Awaited<ReturnType<Registry['manifest']>>>
type Tested = Record<Arch, { source: 'registry' | 'build'; digest: string }>

function platforms(index: Index) {
  const entries = index.manifests
  assert(!index.config && entries?.length === 2, 'Expected exactly two platforms in ' + index.digest)
  return arches.map((arch) => {
    const entry = entries.find((m) => m.platform.os === 'linux' && m.platform.architecture === arch)
    assert(entry, 'Missing linux/' + arch + ' in ' + index.digest)
    return digest(entry.digest)
  })
}

async function native(reg: Registry, arch: Arch, ref: string, release?: Release) {
  const manifest = await reg.manifest(ref)
  if (!manifest) return null
  assert(manifest.config && !manifest.manifests, 'Expected a single image for ' + ref)
  const config = await reg.config(manifest.config.digest)
  assert.equal(config.os + '/' + config.architecture, 'linux/' + arch, 'Wrong platform for ' + ref)
  const labels = config.config.Labels
  const version = labels['org.opencontainers.image.version']
  const revision = labels['org.opencontainers.image.revision']
  assert.match(revision, /^[0-9a-f]{40}$/, 'Missing revision for ' + ref)
  if (release) {
    assert.equal(version, release.version, 'Wrong version for ' + ref)
    assert.equal(revision, release.revision, 'Wrong revision for ' + ref)
  }
  return { digest: manifest.digest, config: manifest.config.digest, version, revision }
}

function verifyIndex(index: Index, children: (Native | null)[]) {
  assert.deepEqual(
    platforms(index),
    children.map((child) => child?.digest),
    'Combined version conflicts with the two tested images. Never overwrite it',
  )
}

export async function inspect(reg: Registry, release: Release) {
  const children = await Promise.all(
    arches.map((arch) => native(reg, arch, release.version + '-' + arch, release)),
  )
  const index = await reg.manifest(release.version)
  if (index) verifyIndex(index, children)
  return { children, index }
}

async function checkLatest(reg: Registry, release: Release, index: Index | null) {
  const latest = await reg.manifest('latest')
  if (!latest || latest.digest === index?.digest) return latest?.digest
  const [amd, arm] = platforms(latest)
  const previous = await native(reg, 'amd64', amd)
  assert(previous, 'Missing latest AMD64 image')
  await native(reg, 'arm64', arm, previous)
  assert(
    olderThan(previous.version, release.version),
    'Refusing to replace equal or newer latest ' + previous.version,
  )
  assert.equal(
    (await reg.manifest(previous.version))?.digest,
    latest.digest,
    'latest does not match its published version',
  )
  return latest.digest
}

// Both the offline rehearsal and Actions use this sequence. The caller supplies
// every side effect. Never resolve a mutable tag as an imagetools source.
export async function publish(
  reg: Registry,
  release: Release,
  tested: Tested,
  docker: (...args: string[]) => string,
  createdDigest: () => string,
) {
  const { version } = release
  const { children, index } = await inspect(reg, release)
  const latest = await checkLatest(reg, release, index)
  function check(arch: Arch, child: Native | null) {
    const receipt = tested[arch]
    assert(receipt.source === 'registry' || receipt.source === 'build', 'Unknown test receipt')
    const expected = digest(receipt.digest)
    if (receipt.source === 'registry') {
      assert.equal(child?.digest, expected, 'Tested registry image changed for ' + arch)
    } else if (child) {
      assert.equal(child.config, expected, 'Image differs from tested build for ' + arch)
    }
  }
  // Check BOTH receipts before the first write, including on a failed-job rerun.
  arches.forEach((arch, i) => check(arch, children[i]))
  for (const [i, arch] of arches.entries()) {
    if (children[i]) continue
    const tag = version + '-' + arch
    const ref = image + ':' + tag
    docker('load', '-i', 'images/' + arch + '.tar')
    docker('tag', 'bookshelf:' + arch, ref)
    assert.equal(await reg.manifest(tag), null, tag + ' appeared during upload preparation')
    const output = docker('push', '--platform', 'linux/' + arch, ref)
    const pushed = digest(output.match(/digest: (sha256:[a-f0-9]{64})/)?.[1] ?? '')
    const child = await native(reg, arch, tag, release)
    assert.equal(child?.digest, pushed, 'Registry digest differs from push for ' + arch)
    check(arch, child)
    children[i] = child
  }
  function create(tag: string, hashes: string[]) {
    docker(
      'buildx',
      'imagetools',
      'create',
      '-t',
      image + ':' + tag,
      '--metadata-file',
      'result.json',
      ...hashes.map((hash) => image + '@' + hash),
    )
    return digest(createdDigest())
  }

  let hash = index?.digest
  if (!hash) {
    assert.equal(await reg.manifest(version), null, 'Version appeared during publication')
    hash = create(
      version,
      children.map((child) => child!.digest),
    )
  }
  const combined = await reg.manifest(hash)
  assert(combined)
  verifyIndex(combined, children)
  docker('pull', image + '@' + hash)
  for (const [i, arch] of arches.entries()) {
    const tag = version + '-' + arch
    assert.equal(
      (await reg.manifest(tag))?.digest,
      children[i]?.digest,
      tag + ' changed during publication',
    )
  }
  assert.equal((await reg.manifest(version))?.digest, hash, 'Version digest changed')
  assert.equal((await reg.manifest('latest'))?.digest, latest, 'latest changed during publication')
  if (latest !== hash) assert.equal(create('latest', [hash]), hash, 'latest copy changed the digest')
  assert.equal((await reg.manifest('latest'))?.digest, hash, 'latest verification failed')
  return hash
}
