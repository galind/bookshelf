import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export const repository = 'galind/bookshelf'
export const image = 'ghcr.io/' + repository
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function olderThan(a: string, b: string) {
  assert(stable.test(a) && stable.test(b), 'Expected two stable versions')
  const parts = b.split('.')
  for (const [i, part] of a.split('.').entries()) {
    if (part !== parts[i]) return BigInt(part) < BigInt(parts[i])
  }
  return false
}

export function validateVersion(tag: string, read = (file: string) => readFileSync(file, 'utf8')) {
  const pkg = JSON.parse(read('package.json'))
  const lock = JSON.parse(read('package-lock.json'))
  const version: string = pkg.version
  assert(typeof version === 'string' && stable.test(version), 'Expected a stable X.Y.Z package version')
  assert.equal(tag, 'v' + version, 'Release tag must be v' + version)
  for (const entry of [pkg, lock, lock.packages['']]) {
    assert.equal(entry.name, 'bookshelf', 'Check package and lockfile names')
    assert.equal(entry.version, version, 'Check both lockfile versions against package.json')
  }
  const pins = read('.env.example')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('BOOKSHELF_VERSION='))
  assert.deepEqual(pins, ['BOOKSHELF_VERSION=' + version], 'Update .env.example')
  const refs = read('README.md').match(/ghcr\.io\/galind\/bookshelf:[^\s`]+/g)
  assert(
    refs?.length && refs.every((ref) => ref === image + ':' + version),
    'Update README Docker examples',
  )
  return version
}

export function validateSource(
  tag: string,
  resume: boolean,
  eventSha: string,
  git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim(),
) {
  const head = git('rev-parse', 'HEAD')
  assert.equal(head, eventSha, 'Checkout does not match the workflow commit')
  assert.equal(
    head,
    git('rev-parse', 'refs/remotes/origin/main'),
    'main advanced. Check the release runbook',
  )
  const revision = git('rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}')
  if (resume) {
    assert.equal(git('merge-base', revision, head), revision, 'Tag is not on main')
    const changes = git(
      'diff',
      '--name-only',
      '--no-renames',
      revision,
      head,
      '--',
      '.',
      ':!.github/workflows',
      ':!docs',
      ':!scripts/release',
      ':!tests/release.test.ts',
    )
    assert.equal(changes, '', 'Application or build inputs changed since the tag. Cut a new version')
  } else {
    assert.equal(revision, head, 'New tag must point at the tested main commit')
  }
  return revision
}
