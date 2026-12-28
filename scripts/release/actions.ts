import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { archive } from './archive.ts'
import { inspect, publish } from './publish.ts'
import { registry } from './registry.ts'
import { image, repository, validateSource, validateVersion } from './version.ts'

const env = process.env
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const mode = process.argv[2]
assert(
  env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === repository,
  'Actions only. Use npm run release:rehearse locally',
)
assert(mode === 'prepare' || mode === 'publish')
const resume = env.GITHUB_EVENT_NAME === 'workflow_dispatch'
const tag = env.RELEASE_TAG ?? ''
const version = validateVersion(tag)
const event = json(env.GITHUB_EVENT_PATH!)
if (resume) {
  assert(env.GITHUB_REF === 'refs/heads/main' && event.inputs.resume_tag === tag)
} else {
  assert(
    env.GITHUB_EVENT_NAME === 'push' && event.created && !event.deleted && !event.forced,
    'Only new tag pushes or explicit recovery from main may publish',
  )
  assert.equal(env.GITHUB_REF, 'refs/tags/' + tag)
}
const revision = validateSource(tag, resume, env.GITHUB_SHA!)
const release = { version, revision }
const reg = await registry(fetch)

if (mode === 'prepare') {
  const { children } = await inspect(reg, release)
  const existing = { amd64: children[0]?.digest, arm64: children[1]?.digest }
  console.log('Testing', tag, revision, 'existing images', existing)
  appendFileSync(
    env.GITHUB_OUTPUT!,
    'revision=' + revision + '\nexisting=' + JSON.stringify(existing) + '\n',
  )
} else {
  assert.equal(revision, env.TESTED_REVISION, 'Tag changed since testing')
  const docker = (...args: string[]) => {
    console.log('docker', ...args)
    return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  }
  const tested = { amd64: json('images/amd64.json'), arm64: json('images/arm64.json') }
  for (const arch of ['amd64', 'arm64'] as const) {
    if (tested[arch].source === 'build') {
      assert.deepEqual(archive(arch, release), tested[arch], 'Unexpected archive for ' + arch)
    }
  }
  const hash = await publish(
    reg,
    release,
    tested,
    docker,
    () => json('result.json')['containerimage.descriptor'].digest,
  )
  const summary = [
    '## Bookshelf ' + version,
    revision,
    image + ':' + version,
    image + '@' + hash,
    'Verified linux/amd64, linux/arm64 and latest.',
  ].join('\n\n')
  console.log(summary)
  appendFileSync(env.GITHUB_STEP_SUMMARY!, summary + '\n')
}
