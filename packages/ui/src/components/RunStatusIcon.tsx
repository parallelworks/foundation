import type { ComponentPropsWithRef } from 'react'
import { cx } from '../cx'
import type { RunStatus } from '../engine'
import {
  CancelFilledIcon,
  FailFilledIcon,
  type IconType,
  NotRunningIcon,
  PendingRingIcon,
  RunningRingIcon,
  SkipIcon,
  SuccessFilledIcon,
  WarningFilledIcon,
} from '../icons'
import { runStatusMark } from '../status'
import { useStrings } from './Provider'
import { Tooltip } from './Tooltip'
import { type Tone, toneIcon } from './tone'

interface Look {
  icon: IconType
  /** Fainter, for what has not begun. */
  faint?: boolean
}

/** A status the icon shows: a run's, or one a host maps onto it, such as
 *  `pending` for something queued and `warning` for something done with problems. */
export type RunStatusIconStatus = RunStatus | 'pending' | 'warning'

// A status that has ended is a solid shape with its mark cut out; one still open is a ring,
// whose arc turns while it runs. Its tone, and whether it is a ring, come from `runStatusMark`.
const looks: Record<NonNullable<RunStatusIconStatus>, Look> = {
  pending: { icon: PendingRingIcon },
  started: { icon: RunningRingIcon },
  running: { icon: RunningRingIcon },
  completed: { icon: SuccessFilledIcon },
  warning: { icon: WarningFilledIcon },
  failed: { icon: FailFilledIcon },
  error: { icon: FailFilledIcon },
  skipped: { icon: SkipIcon },
  'skipped-failed': { icon: SkipIcon },
  canceled: { icon: CancelFilledIcon },
  faulted: { icon: RunningRingIcon },
  canceling: { icon: RunningRingIcon },
  '': { icon: NotRunningIcon, faint: true },
}

/** The icon a run status draws. */
export function runStatusIconOf(status: RunStatusIconStatus): IconType {
  return looks[status ?? ''].icon
}

/** The tone a run status reads in, so a host's own mark for it, such as a lamp, matches the
 *  icon: `<StatusLabel variant={runStatusTone(status)}>`. */
export function runStatusTone(status: RunStatusIconStatus): Tone {
  return runStatusMark(status).variant
}

/** Any other span attribute and the ref reach the icon's element, so it can be a Tooltip's or a
 *  popover's direct child. */
export interface RunStatusIconProps
  extends Omit<ComponentPropsWithRef<'span'>, 'children' | 'className'> {
  status: RunStatusIconStatus
  /** Names the icon in place of `strings.dag.statusLabel`, for a host's own status
   *  shown in a run's look, such as "Provisioning" as running. */
  label?: string | undefined
  /** Shows the name on hover and focus too, for an icon that stands without words. */
  tooltip?: boolean | undefined
  className?: string | undefined
}

/** A run's, job's or step's status as an icon in its tone, beside the name of what ran. It
 *  is named by `label`, or else `strings.dag.statusLabel`. To say the status in words beside it,
 *  use `RunStatusLabel`. */
export function RunStatusIcon({
  status,
  label: ownLabel,
  tooltip = false,
  className,
  ...rest
}: RunStatusIconProps) {
  const { dag } = useStrings()
  const look = looks[status ?? '']
  const Icon = look.icon
  const label = ownLabel ?? dag.statusLabel(status ?? '')
  const icon = (
    <span
      {...rest}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      data-status={status || 'not-run'}
      className={cx('flex h-2 items-center', toneIcon[runStatusTone(status)], className)}
    >
      <Icon aria-hidden="true" className={cx(look.faint && 'opacity-55')} />
    </span>
  )
  return tooltip && label ? <Tooltip content={label}>{icon}</Tooltip> : icon
}
