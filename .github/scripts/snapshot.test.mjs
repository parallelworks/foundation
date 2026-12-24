import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  changedPackages,
  findSnapshot,
  snapshotManifest,
  snapshotVersion,
  unpack,
} from './snapshot.mjs'

const REPOSITORY = 'owner/repo'
const SHA = '0123456789abcdef0123456789abcdef01234567'
const known = ['i18n', 'problem', 'ui']

test('only the packages a PR changes are published', () => {
  const files = [
    { filename: 'packages/ui/src/Button.tsx' },
    { filename: 'packages/pnpm-lock.yaml' },
    { filename: 'problem/types.go' },
    { filename: 'packages/ui-new/package.json' },
  ]
  assert.deepEqual(changedPackages(files, known), ['ui'])
})

test('a file moved between packages changes both', () => {
  const files = [{ filename: 'packages/ui/src/a.ts', previous_filename: 'packages/i18n/src/a.ts' }]
  assert.deepEqual(changedPackages(files, known), ['i18n', 'ui'])
})

test('a version is a valid prerelease even when the commit starts with a zero', () => {
  assert.equal(snapshotVersion('12', SHA), '0.0.0-pr.12.g0123456')
})

function github({ pull = {}, files = [{ filename: 'packages/ui/a.ts' }], artifacts } = {}) {
  const run = { id: 7, head_sha: SHA, head_repository_id: 1 }
  const paths = {
    'pulls/12': {
      state: 'open',
      head: { sha: SHA, repo: { id: 1, full_name: REPOSITORY } },
      ...pull,
    },
    'pulls/12/files?per_page=100': [files],
    'actions/artifacts?name=packages-12&per_page=100': [
      { artifacts: artifacts ?? [{ expired: false, workflow_run: run }] },
    ],
  }
  return (path) => paths[path] ?? assert.fail(`unexpected request: ${path}`)
}
const find = (get, number = '12') => findSnapshot(number, REPOSITORY, known, get)

test('finds the packages CI packed from the last commit of a PR', () => {
  assert.deepEqual(find(github()), {
    sha: SHA,
    artifact: 'packages-12',
    runId: 7,
    packages: ['ui'],
  })
})

test('files and artifacts on later pages count', () => {
  const get = github()
  const paged = (path) => {
    if (path.startsWith('pulls/12/files')) {
      return [[], ...get(path)]
    }
    return path.startsWith('actions/') ? [{ artifacts: [] }, ...get(path)] : get(path)
  }
  assert.equal(find(paged).runId, 7)
})

for (const number of ['', '0', '12;id', '12\n', '../1', '-1', '1.5']) {
  test(`refuses ${JSON.stringify(number)} as a PR number before any request`, () => {
    assert.throws(() => find(() => assert.fail('requested'), number), /not a pull request number/)
  })
}

for (const [name, repo] of [
  ['a fork', { id: 2, full_name: 'someone/repo' }],
  ['a deleted fork', null],
]) {
  test(`refuses a PR from ${name}`, () => {
    assert.throws(() => find(github({ pull: { head: { sha: SHA, repo } } })), /comes from a fork/)
  })
}

test('refuses a PR that is closed or changes no package', () => {
  assert.throws(() => find(github({ pull: { state: 'closed' } })), /#12 is closed/)
  assert.throws(() => find(github({ files: [{ filename: 'README.md' }] })), /changes none of/)
})

for (const [name, artifact] of [
  ['expired', { expired: true, workflow_run: { id: 7, head_sha: SHA, head_repository_id: 1 } }],
  [
    'from an older commit',
    { expired: false, workflow_run: { id: 7, head_sha: 'f'.repeat(40), head_repository_id: 1 } },
  ],
  [
    'from a fork at the same commit',
    { expired: false, workflow_run: { id: 7, head_sha: SHA, head_repository_id: 2 } },
  ],
]) {
  test(`ignores an artifact that is ${name}`, () => {
    assert.throws(() => find(github({ artifacts: [artifact] })), /CI has no packages/)
  })
}

test('the manifest takes its identity from the workflow, not from the PR', () => {
  const packed = {
    name: '@scope/ui',
    version: '99.0.0',
    gitHead: 'elsewhere',
    publishConfig: { registry: 'https://example.com', tag: 'latest' },
    exports: './dist/index.js',
    dependencies: { '@scope/i18n': '^0.3.0', clsx: '^2.1.1' },
    peerDependencies: { '@scope/problem': '^0.7.0', react: '^19.0.0' },
  }
  const versions = { '@scope/ui': '0.0.0-pr.12.g0123456', '@scope/i18n': '0.0.0-pr.12.g0123456' }
  assert.deepEqual(snapshotManifest(packed, '@scope/ui', SHA, versions), {
    name: '@scope/ui',
    version: '0.0.0-pr.12.g0123456',
    gitHead: SHA,
    exports: './dist/index.js',
    dependencies: { '@scope/i18n': '0.0.0-pr.12.g0123456', clsx: '^2.1.1' },
    peerDependencies: { '@scope/problem': '^0.7.0', react: '^19.0.0' },
  })
  assert.throws(() => snapshotManifest(packed, '@scope/i18n', SHA, versions), /holds @scope\/ui/)
})

function tarball(t, fill) {
  const root = mkdtempSync(join(tmpdir(), 'snapshot-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'package/dist'), { recursive: true })
  fill(join(root, 'package'))
  const path = join(root, 'packed.tgz')
  execFileSync('tar', ['-czf', path, '-C', root, 'package'])
  return { path, out: join(root, 'out') }
}

test('unpacks what a package holds', (t) => {
  const { path, out } = tarball(t, (dir) => writeFileSync(join(dir, 'dist/index.js'), 'code'))
  unpack(path, out)
  assert.equal(readFileSync(join(out, 'dist/index.js'), 'utf8'), 'code')
})

test('refuses a tarball with a link before unpacking it', (t) => {
  const { path, out } = tarball(t, (dir) => symlinkSync('/etc/hosts', join(dir, 'package.json')))
  assert.throws(() => unpack(path, out), /something other than files/)
  assert.throws(() => readFileSync(join(out, 'package.json')), /ENOENT/)
})
