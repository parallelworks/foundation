import { type ReactNode, Suspense, useCallback, useRef, useState } from 'react'
import { Button } from '../../../components/Button'
import { Loader } from '../../../components/Loader'
import { LoadBoundary, onDemand } from '../../../components/onDemand'
import { Popover } from '../../../components/Popover'
import { useStrings } from '../../../components/Provider'
import { cx } from '../../../cx'
import { ChevronDownIcon } from '../../../icons'
import { DEFAULT_EFFORT, EFFORT_LEVELS, type EffortLevel, isEffortLevel } from '../../agent/effort'
import { useChatConfig } from '../../core/config'
import { chipClassName } from '../../ui/chip'

const STOPS = EFFORT_LEVELS

// The slider shows only in the open panel, so it loads as the chip is about to open it.
const effortSlider = onDemand(() => import('./EffortSlider'))

/** How hard the model thinks, as a toolbar chip: it opens a slider through
 *  every level, faster to smarter, the same for every model. A level it
 *  doesn't know shows as it was given. */
export default function EffortPicker({
  effort,
  onPick,
  disabled = false,
  className,
}: {
  /** The level set; empty or unset is the default level. */
  effort: string | null | undefined
  /** With the level picked: once when a drag ends and once per key press, never while the
   *  slider is still moving. */
  onPick: (effort: EffortLevel) => void
  disabled?: boolean | undefined
  /** The chip's classes, for a toolbar whose chips are drawn differently. */
  className?: string | undefined
}) {
  const t = useChatConfig().strings.effort
  const [moving, setMoving] = useState<number | null>(null)
  const set = isEffortLevel(effort) ? effort : DEFAULT_EFFORT
  const index = moving ?? STOPS.indexOf(set)
  const label = (stop: EffortLevel) => t[stop]
  const shown = effort && !isEffortLevel(effort) ? effort : label(set)
  const heading = moving === null ? shown : label(STOPS[index] ?? set)

  return (
    <Popover
      aria-label={t.choose}
      side="top"
      className="w-72"
      onOpenChange={(open) => {
        if (!open) {
          setMoving(null)
        }
      }}
      trigger={
        <button
          type="button"
          onPointerEnter={effortSlider.preload}
          onFocus={effortSlider.preload}
          aria-label={t.named(shown)}
          className={className ?? chipClassName}
          disabled={disabled}
        >
          {/* Every label shares one cell, so the chip keeps its widest label's width and what sits beside it holds still. */}
          <span className="grid min-w-0">
            {[...new Set([shown, ...STOPS.map(label)])].map((text) => (
              <span
                key={text}
                aria-hidden={text === shown ? undefined : true}
                className={cx('col-start-1 row-start-1 truncate', text !== shown && 'invisible')}
              >
                {text}
              </span>
            ))}
          </span>
          <ChevronDownIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
        </button>
      }
    >
      <EffortPanel heading={heading}>
        <SliderPart
          index={index}
          disabled={disabled}
          valueText={(at) => label(STOPS[at] ?? set)}
          onMove={setMoving}
          onCommit={(at) => {
            setMoving(null)
            onPick(STOPS[at] ?? set)
          }}
        />
      </EffortPanel>
    </Popover>
  )
}

/** The open panel: the level over the slider, and what its two ends mean under it. */
export function EffortPanel({ heading, children }: { heading: string; children: ReactNode }) {
  const t = useChatConfig().strings.effort
  return (
    <>
      <p className="text-center font-semibold">{heading}</p>
      {children}
      <div className="mt-1 flex justify-between px-1 text-[11px] theme-muted-text">
        <span>{t.faster}</span>
        <span>{t.smarter}</span>
      </div>
    </>
  )
}

/** In place of the slider while it downloads; with `onRetry`, the download failed. */
export function EffortSliderStandIn({ onRetry }: { onRetry?: (() => void) | undefined }) {
  const t = useChatConfig().strings.effort
  const { common } = useStrings()
  return onRetry ? (
    <div className="mt-2 flex items-center justify-between gap-x-2">
      <span role="alert" className="text-xs text-(--theme-error-text)">
        {t.sliderFailed}
      </span>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        {common.retry}
      </Button>
    </div>
  ) : (
    <div className="mt-2 flex h-9 items-center justify-center">
      <Loader size={16} label={common.loading} />
    </div>
  )
}

// Mounted as the panel opens, so a slider loaded ahead, from a hover, draws at once and its thumb
// takes the panel's first focus.
function SliderPart({
  index,
  disabled,
  valueText,
  onMove,
  onCommit,
}: {
  index: number
  disabled: boolean
  valueText: (index: number) => string
  onMove: (index: number) => void
  onCommit: (index: number) => void
}) {
  const t = useChatConfig().strings.effort
  const { Part: Slider, attempt, retry } = effortSlider.usePart('default')
  const box = useRef<HTMLDivElement>(null)
  // A slider that arrives after the panel opened takes the focus the panel was holding for it.
  const thumbRef = useCallback((input: HTMLInputElement | null) => {
    const panel = box.current?.closest<HTMLElement>('[role="dialog"]')
    if (input && panel && panel === document.activeElement) {
      input.focus()
    }
  }, [])
  return (
    <div ref={box}>
      <LoadBoundary key={attempt} failed={<EffortSliderStandIn onRetry={retry} />}>
        <Suspense fallback={<EffortSliderStandIn />}>
          <Slider
            index={index}
            disabled={disabled}
            name={t.choose}
            valueText={valueText}
            onMove={onMove}
            onCommit={onCommit}
            thumbRef={thumbRef}
          />
        </Suspense>
      </LoadBoundary>
    </div>
  )
}
