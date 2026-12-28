import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

// The jobs that test and build the npm packages. Change detection may skip the
// others, but a commit whose packages went untested is never published.
const PACKAGE_JOBS = ['js', 'js-package']

const POLL_MS = 10_000
// GitHub starts CI from the same push as the publish, though not always first.
const START_MS = 5 * 60_000

/** Whether a commit's CI run lets it be published: `wait`, `pass`, or the reason it can't be. */
export function verdict(run, jobs = []) {
  if (!run || run.status !== 'completed') {
    return 'wait'
  }
  if (run.conclusion !== 'success') {
    return `CI ended as ${run.conclusion}`
  }
  for (const name of PACKAGE_JOBS) {
    const conclusion = jobs.find((job) => job.name === name)?.conclusion ?? 'missing'
    if (conclusion !== 'success') {
      return `CI job ${name} is ${conclusion}`
    }
  }
  return 'pass'
}

/** Resolves once CI has passed for `sha` on canary, and rejects if it can't. `get` reads a path of
 *  the repository's API. */
export async function waitForCI(sha, get, { pollMs = POLL_MS, startMs = START_MS } = {}) {
  const giveUp = Date.now() + startMs
  for (;;) {
    const query = new URLSearchParams({ head_sha: sha, event: 'push', branch: 'canary' })
    const [run] = (await get(`actions/workflows/ci.yml/runs?${query}`)).workflow_runs
    const passed = run?.status === 'completed' && run.conclusion === 'success'
    const jobs = passed ? (await get(`actions/runs/${run.id}/jobs?per_page=100`)).jobs : []
    const result = verdict(run, jobs)
    if (result === 'pass') {
      return run.html_url
    }
    if (result !== 'wait') {
      throw new Error(`${result} for ${sha}: ${run.html_url}`)
    }
    if (!run && Date.now() > giveUp) {
      throw new Error(`CI never ran on canary for ${sha}`)
    }
    await sleep(pollMs)
  }
}

async function getFromGitHub(path) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
        headers: { authorization: `Bearer ${GITHUB_TOKEN}` },
      })
      if (!response.ok) {
        throw new Error(`GET ${path} answered ${response.status}`)
      }
      return await response.json()
    } catch (error) {
      if (attempt === 5) {
        throw error
      }
      await sleep(attempt * 2000)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(`CI passed: ${await waitForCI(process.env.GITHUB_SHA, getFromGitHub)}`)
  } catch (error) {
    console.log(`::error::Not publishing. ${error.message}`)
    process.exitCode = 1
  }
}
