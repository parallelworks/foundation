import { Slider as BaseSlider } from '@base-ui/react/slider'
import type { CSSProperties } from 'react'
import { cx } from '../../../cx'
import { EFFORT_LEVELS } from '../../agent/effort'

const LAST = EFFORT_LEVELS.length - 1

const percentAt = (index: number) => (index / LAST) * 100

// The groove reaches past the end stops by its own radius, so their dots sit inside its round ends;
// the fill stops under the thumb's center, measured along the stops rather than the groove.
const GROOVE_OVERHANG = '0.25rem'
const fillEnd = (index: number) =>
  `calc(${GROOVE_OVERHANG} + (100% - 2 * ${GROOVE_OVERHANG}) * ${index / LAST})`

// The ring takes the scale's color under it.
function ringColor(index: number): string {
  const at = percentAt(index)
  return at <= 50
    ? `color-mix(in oklch, var(--effort-fast) ${100 - at * 2}%, var(--effort-mid))`
    : `color-mix(in oklch, var(--effort-mid) ${200 - at * 2}%, var(--effort-smart))`
}

const onlyValue = (value: number | readonly number[]) =>
  typeof value === 'number' ? value : (value[0] ?? 0)

// Steps from a key or a press on the track glide; a drag follows the pointer.
const glide =
  'transition-[inset-inline-start] duration-150 ease-out group-data-dragging:transition-none motion-reduce:transition-none'

/** The effort picker's slider through every level, which loads as the picker opens. */
export default function EffortSlider({
  index,
  disabled,
  name,
  valueText,
  onMove,
  onCommit,
  thumbRef,
}: {
  /** The level's place among the levels. */
  index: number
  disabled: boolean
  /** Names the thumb. */
  name: string
  /** What a level at a place reads as. */
  valueText: (index: number) => string
  /** As the thumb moves, before it settles. */
  onMove: (index: number) => void
  /** Once when a drag ends and once per key press. */
  onCommit: (index: number) => void
  /** The thumb's range input, which takes focus. */
  thumbRef?: ((input: HTMLInputElement | null) => void) | undefined
}) {
  return (
    <BaseSlider.Root
      value={index}
      min={0}
      max={LAST}
      step={1}
      disabled={disabled}
      onValueChange={(value) => onMove(onlyValue(value))}
      onValueCommitted={(value) => onCommit(onlyValue(value))}
      className="effort-scale group mt-2 w-full"
      style={{ '--effort-ring': ringColor(index) } as CSSProperties}
    >
      <BaseSlider.Control className="flex w-full cursor-pointer touch-none select-none items-center px-2.5 py-2 data-disabled:cursor-not-allowed data-disabled:opacity-50">
        <BaseSlider.Track className="relative h-2 w-full">
          <span
            aria-hidden="true"
            className="effort-scale-fill absolute inset-y-0 -inset-x-1 overflow-hidden rounded-full"
          >
            <span
              className={cx('absolute inset-y-0 end-0 bg-(--theme-border)', glide)}
              style={{ insetInlineStart: fillEnd(index) }}
            />
          </span>
          {EFFORT_LEVELS.map((stop, at) => (
            <span
              key={stop}
              aria-hidden="true"
              className={cx(
                'absolute top-1/2 size-1 -translate-1/2 rounded-full',
                at < index ? 'bg-(--theme-app-bg)/60' : 'bg-(--theme-border-strong)',
              )}
              style={{ insetInlineStart: `${percentAt(at)}%` }}
            />
          ))}
          <BaseSlider.Thumb
            aria-label={name}
            inputRef={thumbRef}
            getAriaValueText={(_, value) => valueText(value)}
            // The thumb holds the range input, so focus shows on it when the input has it.
            className={cx(
              'size-5 rounded-full border-2 border-(--effort-ring) bg-(--effort-thumb) shadow-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-(--theme-focus)',
              glide,
            )}
          />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  )
}
