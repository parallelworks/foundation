import type { RunStatusIconStatus } from './components/RunStatusIcon'
import type { Tone } from './components/tone'

/** What a state means, which decides how its lamp looks everywhere a state shows:
 *  - `healthy`: up and steady, such as a running cluster, Active, Online or Enabled (green).
 *  - `progress`: work under way, such as Starting, Updating or Deleting (blue, pulsing).
 *  - `waiting`: not started yet, such as Pending, Queued or Scheduled (an unlit ring).
 *  - `off`: off or not in use, such as Stopped, Disabled or an unattached disk (an unlit ring).
 *  - `attention`: needs a look, such as Retrying, Paused or Degraded (amber).
 *  - `failed`: Error or Failed (red). */
export type StatusTone = 'healthy' | 'progress' | 'waiting' | 'off' | 'attention' | 'failed'

/** The props a `StatusLabel` takes for a tone. */
export interface StatusLook {
  variant: Exclude<Tone, 'default'>
  off: boolean
  pulse: boolean
}

const LOOKS: Record<StatusTone, StatusLook> = {
  healthy: { variant: 'success', off: false, pulse: false },
  progress: { variant: 'info', off: false, pulse: true },
  waiting: { variant: 'muted', off: true, pulse: false },
  off: { variant: 'muted', off: true, pulse: false },
  attention: { variant: 'warning', off: false, pulse: false },
  failed: { variant: 'error', off: false, pulse: false },
}

const TONES: Record<string, StatusTone> = {
  // Healthy, steady.
  running: 'healthy',
  active: 'healthy',
  online: 'healthy',
  enabled: 'healthy',
  reporting: 'healthy',
  verified: 'healthy',
  published: 'healthy',
  passed: 'healthy',
  connected: 'healthy',
  on: 'healthy',
  'in-use': 'healthy',
  provisioned: 'healthy',
  up: 'healthy',
  ok: 'healthy',
  healthy: 'healthy',
  completed: 'healthy',
  succeeded: 'healthy',
  success: 'healthy',
  // Work in progress.
  updating: 'progress',
  starting: 'progress',
  stopping: 'progress',
  canceling: 'progress',
  cancelling: 'progress',
  deleting: 'progress',
  provisioning: 'progress',
  creating: 'progress',
  installing: 'progress',
  resuming: 'progress',
  restarting: 'progress',
  pulling: 'progress',
  terminating: 'progress',
  configuring: 'progress',
  completing: 'progress',
  destroying: 'progress',
  syncing: 'progress',
  checking: 'progress',
  connecting: 'progress',
  // Waiting.
  pending: 'waiting',
  queued: 'waiting',
  ready: 'waiting',
  scheduled: 'waiting',
  scheduling: 'waiting',
  // Off, or not in use.
  stopped: 'off',
  disabled: 'off',
  off: 'off',
  'not-reporting': 'off',
  'not-configured': 'off',
  unpublished: 'off',
  available: 'off',
  terminated: 'off',
  offline: 'off',
  deleted: 'off',
  canceled: 'off',
  cancelled: 'off',
  inactive: 'off',
  unprovisioned: 'off',
  unknown: 'off',
  disconnected: 'off',
  // Needs attention.
  retrying: 'attention',
  retryable: 'attention',
  paused: 'attention',
  degraded: 'attention',
  unreachable: 'attention',
  warning: 'attention',
  'update-available': 'attention',
  drain: 'attention',
  draining: 'attention',
  drained: 'attention',
  preempted: 'attention',
  // A job held in the queue waits on someone to release it.
  held: 'attention',
  suspended: 'attention',
  partial: 'attention',
  // A cluster whose connection waits on its owner, such as for a password.
  'input-needed': 'attention',
  // Failed.
  error: 'failed',
  failed: 'failed',
  failure: 'failed',
  faulted: 'failed',
  discarded: 'failed',
  'node-fail': 'failed',
  'boot-fail': 'failed',
  timeout: 'failed',
  deadline: 'failed',
  'out-of-memory': 'failed',
  'delete-failed': 'failed',
  'destroy-failed': 'failed',
  down: 'failed',
}

/** A state as a key: lower case, with spaces and underscores as dashes. */
function key(state: string): string {
  return state
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
}

/** What a state means. `work` is for something that runs and ends, such as a job,
 *  whose running is progress rather than a steady state. A state with no entry
 *  reads as `fallback`, off by default. */
export function statusTone(
  state: string | null | undefined,
  { work = false, fallback = 'off' }: { work?: boolean; fallback?: StatusTone } = {},
): StatusTone {
  if (!state) {
    return fallback
  }
  const k = key(state)
  if (work && k === 'running') {
    return 'progress'
  }
  return TONES[k] ?? (k.startsWith('drain') ? 'attention' : fallback)
}

/** The `StatusLabel` props for a tone. */
export function toneLook(tone: StatusTone): StatusLook {
  return LOOKS[tone]
}

/** The `StatusLabel` props for a state, such as `<StatusLabel {...statusLook(state)}>`. */
export function statusLook(
  state: string | null | undefined,
  options?: { work?: boolean; fallback?: StatusTone },
): StatusLook {
  return LOOKS[statusTone(state, options)]
}

const RUNNING: StatusLook = { variant: 'info', off: true, pulse: true }

// As the run status icon draws it: a ring while a run is open, whose arc turns while it runs, and a
// filled shape once it ends. Under way reads in info blue, keeping amber for warnings alone.
const RUN_MARKS: Record<NonNullable<RunStatusIconStatus>, StatusLook> = {
  pending: { variant: 'muted', off: true, pulse: false },
  started: RUNNING,
  running: RUNNING,
  canceling: RUNNING,
  completed: { variant: 'success', off: false, pulse: false },
  warning: { variant: 'warning', off: false, pulse: false },
  failed: { variant: 'error', off: false, pulse: false },
  error: { variant: 'error', off: false, pulse: false },
  skipped: { variant: 'muted', off: false, pulse: false },
  'skipped-failed': { variant: 'muted', off: false, pulse: false },
  canceled: { variant: 'info', off: false, pulse: false },
  faulted: { variant: 'error', off: true, pulse: true },
  '': { variant: 'muted', off: true, pulse: false },
}

/** A run's status as a lamp, for a host that draws its own mark rather than a
 *  `RunStatusIcon`: unlit (a ring) while the run is open, pulsing while it runs. A status
 *  the icon doesn't know reads as not run. */
export function runStatusMark(status: RunStatusIconStatus | undefined): StatusLook {
  return RUN_MARKS[(status ?? '') as NonNullable<RunStatusIconStatus>] ?? RUN_MARKS['']
}
