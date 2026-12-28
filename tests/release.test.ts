import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { archive } from '../scripts/release/archive.ts'
import { inspect, publish } from '../scripts/release/publish.ts'
import { registry } from '../scripts/release/registry.ts'
import { image, validateSource, validateVersion } from '../scripts/release/version.ts'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const tag = 'v' + pkg.version

test('the checkout has a stable version, synchronized lockfile and deployment examples', () => {
  assert.equal(validateVersion(tag), pkg.version)
  for (const bad of [pkg.version, tag + '-rc.1', 'v01.0.0', 'v1.0', tag + '\n', 'refs/tags/' + tag]) {
    assert.throws(() => validateVersion(bad))
  }
  for (const file of ['package-lock.json', '.env.example', 'README.md']) {
    assert.throws(() =>
      validateVersion(tag, (name) => {
        const text = readFileSync(name, 'utf8')
        return file === name ? text.replaceAll(pkg.version, pkg.version + '-stale') : text
      }),
    )
  }
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  lock.packages[''].version += '-changed'
  assert.throws(
    () =>
      validateVersion(tag, (name) =>
        name === 'package.json' ? JSON.stringify(pkg) : JSON.stringify(lock),
      ),
    /lockfile/,
  )
  for (const version of ['01.0.0', '1.0.0-rc', '1.1.1+build']) {
    assert.throws(() => validateVersion('v' + version, () => JSON.stringify({ version })), /stable/)
  }
})

test('new tags require the event commit at main, recovery allows only a matching ancestor', () => {
  // No tags or scratch Git repositories are created.
  const source = { head: 'a', main: 'a', tagged: 'a', base: 'a', changes: '' }
  const git = (...args: string[]) => {
    if (args[0] === 'merge-base') return source.base
    if (args[0] === 'diff') return source.changes
    if (args[1] === 'HEAD') return source.head
    if (args[1] === 'refs/remotes/origin/main') return source.main
    assert.equal(args.at(-1), 'refs/tags/' + tag + '^{commit}')
    return source.tagged
  }
  assert.equal(validateSource(tag, false, 'a', git), 'a')
  assert.throws(() => validateSource(tag, false, 'b', git), /workflow commit/)
  source.main = 'b'
  assert.throws(() => validateSource(tag, false, 'a', git), /advanced/)
  source.head = 'b'
  assert.throws(() => validateSource(tag, false, 'b', git), /New tag/)
  assert.equal(validateSource(tag, true, 'b', git), 'a')
  source.changes = 'Dockerfile'
  assert.throws(() => validateSource(tag, true, 'b', git), /inputs changed/)
  source.base = 'c'
  assert.throws(() => validateSource(tag, true, 'b', git), /not on main/)
})

const version = '1.10.0'
const revision = 'a'.repeat(40)
const release = { version, revision }
const amd = version + '-amd64'
const arm = version + '-arm64'
const sequence = [amd, arm, version, 'latest']
const token = () => Response.json({ token: 'fixture' })
const unknown = () => Response.json({ errors: [{ code: 'MANIFEST_UNKNOWN' }] }, { status: 404 })

test('a saved build must identify one tested platform, version, revision and config', () => {
  const entry = { Config: 'blobs/sha256/example', RepoTags: ['bookshelf:amd64'] }
  const config = {
    os: 'linux',
    architecture: 'amd64',
    config: {
      Labels: {
        'org.opencontainers.image.version': version,
        'org.opencontainers.image.revision': revision,
      },
    },
  }
  const read = (file: string) => Buffer.from(JSON.stringify(file === 'manifest.json' ? [entry] : config))
  assert.deepEqual(archive('amd64', release, read), {
    source: 'build',
    digest: 'sha256:' + createHash('sha256').update(read(entry.Config)).digest('hex'),
  })
  assert.throws(() => archive('amd64', { ...release, version: '2.0.0' }, read))
  assert.throws(() => archive('amd64', { ...release, revision: 'b'.repeat(40) }, read))
  assert.throws(() => archive('arm64', release, read))
  config.architecture = 'arm64'
  assert.throws(() => archive('amd64', release, read))
  assert.throws(() => archive('amd64', release, () => Buffer.from('[]')))
})

// The rehearsal supplies in-memory HTTP responses and a recording Docker
// function. Neither the network nor a command runner is available to publish().
async function simulation() {
  const tags = new Map<string, string>()
  const blobs = new Map<string, string>()
  const writes: string[] = []
  const pulls: string[] = []
  const faults = new Map<string, () => Response>()
  const reg = await registry(async (url, options) => {
    const path = new URL(String(url)).pathname
    if (path === '/token') return token()
    assert.equal(options?.method ?? 'GET', 'GET')
    const ref = path.split('/').at(-1)!
    if (faults.has(ref)) return faults.get(ref)!()
    const hash = tags.get(ref) ?? ref
    const bytes = blobs.get(hash)
    return bytes ? new Response(bytes, { headers: { 'docker-content-digest': hash } }) : unknown()
  })
  function store(data: unknown) {
    const bytes = JSON.stringify(data)
    const hash = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
    blobs.set(hash, bytes)
    return hash
  }
  function build(architecture: string, ver = version, rev = revision) {
    const config = store({
      os: 'linux',
      architecture,
      config: {
        Labels: {
          'org.opencontainers.image.version': ver,
          'org.opencontainers.image.revision': rev,
        },
      },
    })
    const manifest = store({
      schemaVersion: 2,
      mediaType: 'application/vnd.docker.distribution.manifest.v2+json',
      config: { digest: config },
    })
    return { config, manifest }
  }
  function combine(a: string, b: string) {
    return store({
      schemaVersion: 2,
      mediaType: 'application/vnd.docker.distribution.manifest.list.v2+json',
      manifests: [
        { digest: a, platform: { os: 'linux', architecture: 'amd64' } },
        { digest: b, platform: { os: 'linux', architecture: 'arm64' } },
      ],
    })
  }
  const a = build('amd64')
  const b = build('arm64')
  const index = combine(a.manifest, b.manifest)
  let result = ''
  const tested: Parameters<typeof publish>[2] = {
    amd64: { source: 'build', digest: a.config },
    arm64: { source: 'build', digest: b.config },
  }
  function run(interruptAfter?: string) {
    function docker(...args: string[]) {
      if (args[0] === 'load' || args[0] === 'tag') return ''
      if (args[0] === 'pull') {
        pulls.push(args[1])
        return ''
      }
      let dest: string
      if (args[0] === 'push') {
        const isA = args[2] === 'linux/amd64'
        dest = isA ? amd : arm
        assert.deepEqual(args, [
          'push',
          '--platform',
          isA ? 'linux/amd64' : 'linux/arm64',
          image + ':' + dest,
        ])
        result = isA ? a.manifest : b.manifest
      } else {
        dest = args[4] === image + ':latest' ? 'latest' : version
        const sources = dest === 'latest' ? [index] : [a.manifest, b.manifest]
        assert.deepEqual(args, [
          'buildx',
          'imagetools',
          'create',
          '-t',
          image + ':' + dest,
          '--metadata-file',
          'result.json',
          ...sources.map((hash) => image + '@' + hash),
        ])
        result = index
      }
      assert(dest === 'latest' || !tags.has(dest), 'Attempted to overwrite ' + dest)
      tags.set(dest, result)
      writes.push(dest)
      if (dest === interruptAfter) throw new Error('interrupted after ' + dest)
      return 'digest: ' + result + ' size: 123'
    }
    return publish(reg, release, tested, docker, () => result)
  }
  return { tags, blobs, reg, faults, writes, pulls, build, combine, a, b, index, tested, run }
}

test('fresh release uses tested digests, verifies the Docker list and promotes over an older latest', async () => {
  const sim = await simulation()
  const old = '1.9.9'
  const previous = sim.combine(sim.build('amd64', old).manifest, sim.build('arm64', old).manifest)
  sim.tags.set(old, previous).set('latest', previous)
  assert.equal(await sim.run(), sim.index)
  assert.deepEqual(sim.writes, sequence)
  assert.equal(sim.tags.get('latest'), sim.tags.get(version))
  assert.deepEqual(sim.pulls, [image + '@' + sim.index])
})

for (const [i, step] of sequence.entries()) {
  test(
    'interruption after ' + step + ' reuses verified images and only completes missing writes',
    async () => {
      const sim = await simulation()
      await assert.rejects(sim.run(step), /interrupted/)
      assert.deepEqual(sim.writes, sequence.slice(0, i + 1))
      // A new run can re-test registry images. A failed-job rerun keeps the original build receipts.
      const { children } = await inspect(sim.reg, release)
      if (i !== 1) {
        if (children[0]) sim.tested.amd64 = { source: 'registry', digest: children[0].digest }
        if (children[1]) sim.tested.arm64 = { source: 'registry', digest: children[1].digest }
      }
      assert.equal(await sim.run(), sim.index)
      assert.equal(await sim.run(), sim.index)
      assert.deepEqual(sim.writes, sequence)
    },
  )
}

test('wrong revision, version, platform, changed build, missing tested tag or conflicting index stop before writes', async () => {
  for (const problem of ['revision', 'version', 'platform', 'build', 'missing', 'index']) {
    const sim = await simulation()
    if (problem === 'revision') sim.tags.set(arm, sim.build('arm64', version, 'b'.repeat(40)).manifest)
    if (problem === 'version') sim.tags.set(arm, sim.build('arm64', '2.0.0').manifest)
    if (problem === 'platform') sim.tags.set(arm, sim.a.manifest)
    if (problem === 'build') {
      sim.tags.set(arm, sim.b.manifest)
      sim.tested.arm64.digest = sim.a.config
    }
    if (problem === 'missing') sim.tested.arm64 = { source: 'registry', digest: sim.b.manifest }
    if (problem === 'index') {
      sim.tags.set(amd, sim.a.manifest).set(arm, sim.b.manifest)
      sim.tags.set(version, sim.combine(sim.b.manifest, sim.a.manifest))
    }
    await assert.rejects(sim.run(), /Wrong|differs|changed|conflicts/)
    assert.deepEqual(sim.writes, [])
  }
})

test('registry authentication, throttling, ambiguous 404, server, transport and digest failures are fatal', async () => {
  await assert.rejects(
    registry(async () => new Response(null, { status: 401 })),
    /pull token/,
  )
  for (const fault of [
    ...[401, 403, 404, 429, 500].map((status) => () => new Response(null, { status })),
    () => Response.json({ errors: [{ code: 'DENIED' }] }, { status: 404 }),
    () => {
      throw new Error('offline')
    },
    () => new Response('{}', { headers: { 'docker-content-digest': 'sha256:' + '0'.repeat(64) } }),
  ]) {
    const sim = await simulation()
    sim.faults.set(arm, fault)
    await assert.rejects(sim.run(), /lookup failed|offline|does not match/)
    assert.deepEqual(sim.writes, [])
  }
})

test('a late older run cannot move latest backwards', async () => {
  const sim = await simulation()
  const future = '1.11.0'
  const newer = sim.combine(sim.build('amd64', future).manifest, sim.build('arm64', future).manifest)
  sim.tags.set(future, newer).set('latest', newer)
  await assert.rejects(sim.run(), /newer latest/)
  assert.deepEqual(sim.writes, [])
})

test('a replaced architecture tag stops promotion even after a successful combined pull', async () => {
  const sim = await simulation()
  sim.tags.set(amd, sim.a.manifest).set(arm, sim.b.manifest)
  sim.faults.set(amd, () => {
    const hash = sim.pulls.length ? sim.b.manifest : sim.a.manifest
    return new Response(sim.blobs.get(hash), { headers: { 'docker-content-digest': hash } })
  })
  await assert.rejects(sim.run(), /amd64 changed during publication/)
  assert.deepEqual(sim.writes, [version])
})

test('changes during promotion and failed post-write verification cannot pass silently', async () => {
  for (const when of [2, 3]) {
    const sim = await simulation()
    let reads = 0
    sim.faults.set('latest', () => {
      if (++reads !== when) return unknown()
      return new Response(sim.blobs.get(sim.a.manifest), {
        headers: { 'docker-content-digest': sim.a.manifest },
      })
    })
    await assert.rejects(sim.run(), /latest changed|latest verification failed/)
    assert.equal(sim.writes.includes('latest'), when === 3)
  }
})
