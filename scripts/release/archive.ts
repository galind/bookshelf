import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Docker's local image ID may identify a manifest instead of its config.
// The config binds the labels, platform and ordered uncompressed layer hashes.
export function archive(
  arch: string,
  release: { version: string; revision: string },
  read = (path: string) => execFileSync('tar', ['-xOf', 'images/' + arch + '.tar', '--', path]),
) {
  assert(arch === 'amd64' || arch === 'arm64')
  const entries = JSON.parse(read('manifest.json').toString())
  assert.equal(entries.length, 1, 'Expected one image in the archive')
  const { Config, RepoTags } = entries[0]
  assert.deepEqual(RepoTags, ['bookshelf:' + arch], 'Wrong image tag in archive')
  const bytes = read(Config)
  const data = JSON.parse(bytes.toString())
  assert.equal(data.os + '/' + data.architecture, 'linux/' + arch)
  const labels = data.config.Labels
  assert.equal(labels['org.opencontainers.image.revision'], release.revision)
  assert.equal(labels['org.opencontainers.image.version'], release.version)
  return { source: 'build', digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex') }
}

if (import.meta.main) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  console.log(JSON.stringify(archive(process.env.ARCH!, { version, revision: process.env.REVISION! })))
}
