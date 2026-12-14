import { describe, expect, it } from 'vitest'
import {
  clampPermissionMode,
  isNamedPermissionMode,
  permissionModesUpTo,
  planRuledOut,
} from './permissions'

const ALL = ['read-only', 'accept-edits', 'auto', 'bypass-permissions', 'plan']

describe('permissionModesUpTo', () => {
  it('offers every requestable mode up to the ceiling', () => {
    expect(permissionModesUpTo('bypass-permissions', ALL)).toEqual([
      'read-only',
      'plan',
      'accept-edits',
      'auto',
      'bypass-permissions',
    ])
    expect(permissionModesUpTo('auto', ALL)).toEqual(['read-only', 'plan', 'accept-edits', 'auto'])
    expect(permissionModesUpTo('read-only', ALL)).toEqual(['read-only'])
  })

  // A machine that predates auto refuses it, so the menu leaves it out.
  it('offers only the modes the machine accepts', () => {
    expect(permissionModesUpTo('bypass-permissions')).toEqual([
      'read-only',
      'plan',
      'accept-edits',
      'bypass-permissions',
    ])
    expect(permissionModesUpTo('bypass-permissions', ['read-only', 'accept-edits'])).toEqual([
      'read-only',
      'accept-edits',
    ])
  })

  it('offers plan up to a plan ceiling, between read-only and accept-edits', () => {
    expect(permissionModesUpTo('plan', ALL)).toEqual(['read-only', 'plan'])
  })

  it('falls back to the default ceiling for an unknown or missing one', () => {
    expect(permissionModesUpTo(undefined)).toEqual(['read-only', 'plan', 'accept-edits'])
    expect(permissionModesUpTo('')).toEqual(['read-only', 'plan', 'accept-edits'])
  })
})

describe('planRuledOut', () => {
  it('takes plan at a ceiling of plan or above', () => {
    expect(planRuledOut('plan', ALL)).toBeNull()
    expect(planRuledOut('accept-edits', ALL)).toBeNull()
    expect(planRuledOut(undefined)).toBeNull()
  })

  it('rules plan out under a read-only ceiling', () => {
    expect(planRuledOut('read-only', ALL)).toBe('ceiling')
  })

  it('rules plan out on a machine that does not accept it', () => {
    expect(planRuledOut('bypass-permissions', ['read-only', 'accept-edits'])).toBe('unsupported')
  })
})

describe('clampPermissionMode', () => {
  it('keeps a mode the ceiling allows', () => {
    expect(clampPermissionMode('accept-edits', 'accept-edits')).toBe('accept-edits')
  })

  it('lowers a mode above the ceiling to the highest offered', () => {
    expect(clampPermissionMode('bypass-permissions', 'accept-edits')).toBe('accept-edits')
    expect(clampPermissionMode('bypass-permissions', 'auto', ALL)).toBe('auto')
    expect(clampPermissionMode('auto', 'accept-edits', ALL)).toBe('accept-edits')
    expect(clampPermissionMode('auto', 'bypass-permissions')).toBe('bypass-permissions')
    expect(clampPermissionMode('accept-edits', 'read-only')).toBe('read-only')
    expect(clampPermissionMode('accept-edits', 'plan', ALL)).toBe('plan')
  })

  it('keeps plan under a ceiling that allows it', () => {
    expect(clampPermissionMode('plan', 'accept-edits')).toBe('plan')
    expect(clampPermissionMode('plan', 'read-only')).toBe('read-only')
  })
})

describe('isNamedPermissionMode', () => {
  it('names the modes a session can report', () => {
    expect(isNamedPermissionMode('plan')).toBe(true)
    expect(isNamedPermissionMode('yolo')).toBe(false)
    expect(isNamedPermissionMode(undefined)).toBe(false)
  })
})
