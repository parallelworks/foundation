// Publishes a pull request's packages to npm as snapshots, from the tarballs its CI run packed.
// publish.yml runs this from canary with npm credentials, so nothing from the PR may run here, and
// everything it packed is untrusted: the name, version and tag come from canary and GitHub's API.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The directories under packages/ that `files`, from GitHub's API, change. A package canary
 *  doesn't have is left out: npm trusts this workflow only for packages that already exist. */
export function changedPackages(files, known) {
  const paths = files.flatMap((file) => [file.filename, file.previous_filename ?? ''])
  return known.filter((dir) => paths.some((path) => path.startsWith(`packages/${dir}/`)))
}

/** Sorts below every release, and no range without a prerelease of 0.0.0 in it matches it. The `g`
 *  keeps a commit that is all digits from being read as a number, which can't start with a zero. */
export function snapshotVersion(number, sha) {
  return `0.0.0-pr.${number}.g${sha.slice(0, 7)}`
}

/** What to publish for a pull request, or an error saying why it can't be. */
export function findSnapshot(number, repository, known, get) {
  if (!/^[1-9][0-9]*$/.test(number)) {
    throw new Error(`"${number}" is not a pull request number`)
  }
  const pull = get(`pulls/${number}`)
  if (pull.state !== 'open') {
    throw new Error(`#${number} is ${pull.state}`)
  }
  // Null once a fork is deleted.
  if (pull.head.repo?.full_name !== repository) {
    throw new Error(
      `#${number} comes from a fork, and only this repository's branches are published`,
    )
  }
  const { sha } = pull.head
  const packages = changedPackages(get(`pulls/${number}/files?per_page=100`).flat(), known)
  if (packages.length === 0) {
    throw new Error(`#${number} changes none of ${known.join(', ')}`)
  }
  // Any run can upload an artifact by this name, a fork's too, so its commit and repository count.
  const artifact = `packages-${number}`
  const run = get(`actions/artifacts?name=${artifact}&per_page=100`)
    .flatMap((page) => page.artifacts)
    .filter((found) => !found.expired)
    .map((found) => found.workflow_run)
    .find((run) => run.head_sha === sha && run.head_repository_id === pull.head.repo.id)
  if (!run) {
    throw new Error(
      `CI has no packages for ${sha}. Wait for its js-package job, or re-run it if it is over a week old`,
    )
  }
  return { sha, artifact, runId: run.id, packages }
}

/** The manifest to publish, from the one the PR packed. */
export function snapshotManifest(packed, name, sha, versions) {
  if (packed.name !== name) {
    throw new Error(`Expected ${name}, but the tarball holds ${packed.name}`)
  }
  const manifest = { ...packed, version: versions[name], gitHead: sha }
  // pnpm has applied its entry points already, and npm would take any of its own settings from
  // what is left, the registry included.
  delete manifest.publishConfig
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    const dependencies = Object.entries(manifest[field] ?? {})
    if (dependencies.length > 0) {
      manifest[field] = Object.fromEntries(
        dependencies.map(([dependency, range]) => [dependency, versions[dependency] ?? range]),
      )
    }
  }
  return manifest
}

/** Unpacks a tarball into `directory`, refusing links, which could lead out of it. */
export function unpack(tarball, directory) {
  const entries = execFileSync('tar', ['-tvzf', tarball], { encoding: 'utf8', maxBuffer: 2 ** 26 })
  const link = entries.split('\n').find((entry) => entry !== '' && !/^[-d]/.test(entry))
  if (link) {
    throw new Error(`${tarball} holds something other than files: ${link}`)
  }
  mkdirSync(directory, { recursive: true })
  execFileSync('tar', ['-xzf', tarball, '-C', directory, '--strip-components=1'])
}

/** Reads a path of the repository's API. One with a query is a list, answered as its pages. */
function getFromGitHub(path) {
  const list = path.includes('?')
  const args = ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`]
  const output = execFileSync('gh', list ? [...args, '--paginate', '--slurp'] : args, {
    encoding: 'utf8',
    maxBuffer: 2 ** 28,
  })
  return JSON.parse(output)
}

function published(name, version) {
  try {
    return (
      execFileSync('npm', ['view', `${name}@${version}`, 'version'], { stdio: 'pipe' }).length > 0
    )
  } catch {
    return false
  }
}

function publishSnapshot(number, workDir) {
  const known = readdirSync('packages').filter((dir) => existsSync(`packages/${dir}/package.json`))
  const nameOf = (dir) => JSON.parse(readFileSync(`packages/${dir}/package.json`, 'utf8')).name
  const { sha, artifact, runId, packages } = findSnapshot(
    number,
    process.env.GITHUB_REPOSITORY,
    known,
    getFromGitHub,
  )

  const names = packages.map(nameOf)
  const version = snapshotVersion(number, sha)
  const versions = Object.fromEntries(names.map((name) => [name, version]))
  const packed = join(workDir, 'packed')
  execFileSync('gh', ['run', 'download', String(runId), '--name', artifact, '--dir', packed], {
    env: { ...process.env, GH_REPO: process.env.GITHUB_REPOSITORY },
    stdio: 'inherit',
  })

  // Every package is checked before any is published.
  const directories = names.map((name) => {
    const file = name.replace('@', '').replace('/', '-')
    const directory = join(workDir, 'snapshot', file)
    unpack(join(packed, `${file}.tgz`), directory)
    const path = join(directory, 'package.json')
    const manifest = snapshotManifest(JSON.parse(readFileSync(path, 'utf8')), name, sha, versions)
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
    return directory
  })
  for (const [index, name] of names.entries()) {
    if (published(name, version)) {
      console.log(`${name}@${version} is already published.`)
      continue
    }
    // The provenance would name canary's commit as the source, not the PR's, so there is none.
    execFileSync(
      'npm',
      [
        'publish',
        directories[index],
        `--tag=pr-${number}`,
        '--access=public',
        '--ignore-scripts',
        '--provenance=false',
      ],
      { stdio: 'inherit' },
    )
  }
  return names.map((name) => `${name}@${version}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { GITHUB_STEP_SUMMARY, PR, RUNNER_TEMP } = process.env
    const specs = publishSnapshot(PR, RUNNER_TEMP)
    const install = `pnpm add --save-exact ${specs.join(' ')}`
    console.log(install)
    writeFileSync(GITHUB_STEP_SUMMARY, `Snapshot of #${PR}:\n\n\`\`\`sh\n${install}\n\`\`\`\n`)
  } catch (error) {
    // Escaped, so that text from the PR's tarballs can't start a workflow command of its own.
    const message = error.message
      .replaceAll('%', '%25')
      .replaceAll('\r', '%0D')
      .replaceAll('\n', '%0A')
    console.log(`::error::${message}`)
    process.exitCode = 1
  }
}
