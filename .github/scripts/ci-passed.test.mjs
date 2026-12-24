import assert from 'node:assert/strict'
import { test } from 'node:test'
import { verdict, waitForCI } from './ci-passed.mjs'

const passed = [
  { name: 'actions', conclusion: 'success' },
  { name: 'go', conclusion: 'success' },
  { name: 'dev', conclusion: 'success' },
  { name: 'js', conclusion: 'success' },
  { name: 'js-package', conclusion: 'success' },
]
const withJob = (name, conclusion) =>
  passed.map((job) => (job.name === name ? { name, conclusion } : job))
const done = (conclusion) => ({ id: 1, status: 'completed', conclusion, html_url: 'run/1' })

test('a commit whose CI passed is published', () => {
  assert.equal(verdict(done('success'), passed), 'pass')
})

test('a job change detection skipped does not block the packages', () => {
  assert.equal(verdict(done('success'), withJob('go', 'skipped')), 'pass')
  assert.equal(verdict(done('success'), withJob('dev', 'skipped')), 'pass')
})

for (const conclusion of [
  'failure',
  'cancelled',
  'skipped',
  'timed_out',
  'action_required',
  'neutral',
  'stale',
  'startup_failure',
  null,
]) {
  test(`a CI run that ended as ${conclusion} blocks publishing`, () => {
    assert.equal(verdict(done(conclusion), passed), `CI ended as ${conclusion}`)
  })
}

for (const name of ['js', 'js-package']) {
  test(`a ${name} job that was skipped or is missing blocks publishing`, () => {
    assert.equal(verdict(done('success'), withJob(name, 'skipped')), `CI job ${name} is skipped`)
    assert.equal(
      verdict(
        done('success'),
        passed.filter((job) => job.name !== name),
      ),
      `CI job ${name} is missing`,
    )
  })
}

for (const status of ['queued', 'in_progress', 'waiting', 'requested', 'pending']) {
  test(`a CI run that is ${status} is waited for`, () => {
    assert.equal(verdict({ id: 1, status, conclusion: null }), 'wait')
  })
}

function api(runs, jobs = passed) {
  const paths = []
  const get = async (path) => {
    paths.push(path)
    if (path.startsWith('actions/runs/')) {
      return { jobs }
    }
    const run = runs.length > 1 ? runs.shift() : runs[0]
    return { workflow_runs: run ? [run] : [] }
  }
  return { get, paths }
}

test('waits for a run to appear and finish, and asks only for the pushed commit', async () => {
  const { get, paths } = api([undefined, { id: 1, status: 'in_progress' }, done('success')])
  assert.equal(await waitForCI('abc', get, { pollMs: 1 }), 'run/1')
  assert.deepEqual(paths, [
    ...Array(3).fill('actions/workflows/ci.yml/runs?head_sha=abc&event=push&branch=canary'),
    'actions/runs/1/jobs?per_page=100',
  ])
})

test('a run that fails while it is waited for blocks publishing', async () => {
  const { get } = api([{ id: 1, status: 'in_progress' }, done('failure')])
  await assert.rejects(waitForCI('abc', get, { pollMs: 1 }), /CI ended as failure for abc: run\/1/)
})

test('a commit CI never ran for is not published', async () => {
  const { get } = api([undefined])
  await assert.rejects(waitForCI('abc', get, { pollMs: 1, startMs: 20 }), /never ran on canary/)
})
