import { runStatusMark, statusLook, statusTone, toneLook } from './status'

describe('statusTone', () => {
  it('reads a running resource as healthy and a running job as work under way', () => {
    expect(statusTone('running')).toBe('healthy')
    expect(statusTone('RUNNING', { work: true })).toBe('progress')
  })

  it('reads waiting and off states as an unlit lamp', () => {
    for (const state of ['Pending', 'queued', 'stopped', 'Off', 'available', 'terminated']) {
      expect(statusLook(state).off).toBe(true)
    }
  })

  it('reads in use as healthy, starting as progress, paused as attention and error as failed', () => {
    expect(statusTone('In-Use')).toBe('healthy')
    expect(statusTone('starting')).toBe('progress')
    expect(statusLook('starting').pulse).toBe(true)
    expect(statusTone('paused')).toBe('attention')
    expect(statusTone('NODE_FAIL')).toBe('failed')
  })

  it('reads a job by what it needs: done as healthy, canceled unlit, held and suspended as attention', () => {
    expect(statusTone('COMPLETED', { work: true })).toBe('healthy')
    expect(statusLook('CANCELLED', { work: true }).off).toBe(true)
    expect(statusTone('PENDING', { work: true })).toBe('waiting')
    expect(statusTone('HELD', { work: true })).toBe('attention')
    expect(statusTone('SUSPENDED', { work: true })).toBe('attention')
  })

  it('reads a job winding down as work, a preempted one as attention and every way a job dies as failed', () => {
    expect(statusTone('COMPLETING', { work: true })).toBe('progress')
    expect(statusTone('PREEMPTED', { work: true })).toBe('attention')
    for (const state of ['TIMEOUT', 'NODE_FAIL', 'OUT_OF_MEMORY', 'BOOT_FAIL', 'DEADLINE']) {
      expect(statusTone(state, { work: true })).toBe('failed')
    }
  })

  it('reads a queue up as healthy, draining as attention, down as failed and inactive as off', () => {
    expect(statusTone('up')).toBe('healthy')
    expect(statusTone('drain')).toBe('attention')
    expect(statusTone('draining')).toBe('attention')
    expect(statusTone('drained')).toBe('attention')
    expect(statusTone('DRAINED*')).toBe('attention')
    expect(statusTone('down')).toBe('failed')
    expect(statusTone('inactive')).toBe('off')
    expect(statusLook('inactive').off).toBe(true)
  })

  it('reads every state a cluster reports by what it means', () => {
    const tones = {
      on: 'healthy',
      active: 'healthy',
      provisioning: 'progress',
      updating: 'progress',
      stopping: 'progress',
      resuming: 'progress',
      destroying: 'progress',
      connecting: 'progress',
      stopped: 'off',
      off: 'off',
      deleted: 'off',
      input_needed: 'attention',
      failed: 'failed',
      'destroy-failed': 'failed',
    } as const
    for (const [state, tone] of Object.entries(tones)) {
      expect(statusTone(state)).toBe(tone)
    }
    expect(statusLook('destroying').pulse).toBe(true)
    expect(statusLook('connecting').pulse).toBe(true)
    expect(statusLook('disconnected').off).toBe(true)
  })

  it('reads a state it has no entry for as the fallback', () => {
    expect(statusTone('archived')).toBe('off')
    expect(statusTone(undefined, { fallback: 'waiting' })).toBe('waiting')
  })
})

describe('toneLook', () => {
  it('lights every tone but waiting and off, and pulses only work under way', () => {
    expect(toneLook('healthy')).toEqual({ variant: 'success', off: false, pulse: false })
    expect(toneLook('progress')).toEqual({ variant: 'info', off: false, pulse: true })
    expect(toneLook('waiting').off).toBe(true)
    expect(toneLook('off').off).toBe(true)
    expect(toneLook('attention').variant).toBe('warning')
    expect(toneLook('failed').variant).toBe('error')
  })
})

describe('runStatusMark', () => {
  it('rings a run that is open and turns it while it runs', () => {
    for (const status of ['started', 'running', 'canceling'] as const) {
      expect(runStatusMark(status)).toEqual({ variant: 'info', off: true, pulse: true })
    }
    expect(runStatusMark('faulted')).toEqual({ variant: 'error', off: true, pulse: true })
    expect(runStatusMark('pending')).toEqual({ variant: 'muted', off: true, pulse: false })
  })

  it('fills a run that has ended', () => {
    expect(runStatusMark('completed')).toEqual({ variant: 'success', off: false, pulse: false })
    expect(runStatusMark('canceled')).toEqual({ variant: 'info', off: false, pulse: false })
    expect(runStatusMark('error')).toEqual({ variant: 'error', off: false, pulse: false })
  })

  it('reads no status, or one it does not know, as not run', () => {
    expect(runStatusMark(undefined)).toEqual(runStatusMark(''))
    expect(runStatusMark('sideways' as never)).toEqual({
      variant: 'muted',
      off: true,
      pulse: false,
    })
  })
})
