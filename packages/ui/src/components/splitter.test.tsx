// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useLayoutEffect, useState } from 'react'
import { useSplitter } from './splitter'

function Panel({
  side = 'right',
  onCommit,
}: {
  side?: 'left' | 'right'
  onCommit: (px: number) => void
}) {
  const [width, setWidth] = useState(300)
  const splitter = useSplitter({
    width,
    onWidthChange: (px) => {
      onCommit(px)
      setWidth(px)
    },
    min: 200,
    max: 500,
    side,
    defaultWidth: 250,
  })
  return (
    <div data-testid="panel" style={{ width: splitter.width }}>
      <div {...splitter.separatorProps} />
    </div>
  )
}

/** A panel that hands back the width it renders, as one measured by a ResizeObserver does. */
function MeasuredPanel({ onCommit }: { onCommit: (px: number) => void }) {
  const [chosen, setChosen] = useState<number | null>(null)
  const [rendered, setRendered] = useState(300)
  const splitter = useSplitter({
    width: chosen ?? rendered,
    onWidthChange: (px) => {
      onCommit(px)
      setChosen(px)
    },
    min: 200,
    max: 500,
    side: 'right',
  })
  useLayoutEffect(() => setRendered(splitter.width), [splitter.width])
  return (
    <div data-testid="panel" style={{ width: splitter.width }}>
      <div {...splitter.separatorProps} />
    </div>
  )
}

const handle = () => screen.getByRole('separator', { name: 'Resize panel' })
const pointer = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', clientX: number) =>
  fireEvent[type](handle(), { clientX, pointerId: 1, pointerType: 'mouse' })

describe('useSplitter', () => {
  it('follows a drag within bounds, and commits once when it ends', () => {
    const onCommit = vi.fn()
    render(<Panel onCommit={onCommit} />)
    pointer('pointerDown', 100)
    pointer('pointerMove', 180)
    expect(screen.getByTestId('panel').style.width).toBe('380px')
    pointer('pointerMove', 900)
    expect(screen.getByTestId('panel').style.width).toBe('500px')
    expect(onCommit).not.toHaveBeenCalled()
    pointer('pointerUp', 900)
    expect(onCommit).toHaveBeenCalledOnce()
    expect(onCommit).toHaveBeenCalledWith(500)
  })

  it('commits a drag on a panel whose width follows what it renders', () => {
    const onCommit = vi.fn()
    render(<MeasuredPanel onCommit={onCommit} />)
    pointer('pointerDown', 100)
    pointer('pointerMove', 180)
    pointer('pointerUp', 180)
    expect(onCommit).toHaveBeenCalledWith(380)
    expect(screen.getByTestId('panel').style.width).toBe('380px')
  })

  it('widens away from the panel from a left-edge handle', () => {
    const onCommit = vi.fn()
    render(<Panel side="left" onCommit={onCommit} />)
    fireEvent.keyDown(handle(), { key: 'ArrowLeft' })
    expect(onCommit).toHaveBeenLastCalledWith(316)
  })

  it('moves by keys, jumps to its bounds, and resets on a double-click', () => {
    const onCommit = vi.fn()
    render(<Panel onCommit={onCommit} />)
    fireEvent.keyDown(handle(), { key: 'ArrowRight' })
    expect(handle()).toHaveAttribute('aria-valuenow', '316')
    expect(handle()).toHaveAttribute('aria-valuetext', '316 pixels wide')
    fireEvent.keyDown(handle(), { key: 'End' })
    expect(handle()).toHaveAttribute('aria-valuenow', '500')
    fireEvent.keyDown(handle(), { key: 'Home' })
    expect(handle()).toHaveAttribute('aria-valuenow', '200')
    fireEvent.doubleClick(handle())
    expect(handle()).toHaveAttribute('aria-valuenow', '250')
    expect(handle()).toHaveAttribute('aria-valuemin', '200')
    expect(handle()).toHaveAttribute('aria-valuemax', '500')
  })

  it('fills the handle with the focus color when the keyboard reaches it', () => {
    render(<Panel onCommit={vi.fn()} />)
    expect(screen.getByRole('separator').className).toContain('focus-visible:bg-(--theme-focus)')
  })
})
