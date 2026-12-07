// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NavigationProgress } from './NavigationProgress'

let reduced = false
beforeEach(() => {
  reduced = false
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: reduced, addEventListener() {}, removeEventListener() {} })),
  )
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const bar = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-navigation-progress]')

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('NavigationProgress', () => {
  it('shows nothing for a load that ends before its delay', () => {
    const { container, rerender } = render(<NavigationProgress active />)
    wait(100)
    rerender(<NavigationProgress active={false} />)
    wait(1000)
    expect(bar(container)).toBeNull()
  })

  it('shows a bar for the eye only once a load outlasts its delay, then grows it', () => {
    const { container } = render(<NavigationProgress active delay={300} />)
    wait(299)
    expect(bar(container)).toBeNull()
    wait(1)
    expect(bar(container)).toHaveAttribute('data-navigation-progress', 'start')
    expect(bar(container)).toHaveAttribute('aria-hidden', 'true')
    wait(50)
    expect(bar(container)).toHaveAttribute('data-navigation-progress', 'run')
  })

  it('runs to the end once the load is done, fades, then leaves', () => {
    const { container, rerender } = render(<NavigationProgress active delay={0} />)
    wait(50)
    rerender(<NavigationProgress active={false} delay={0} />)
    expect(bar(container)).toHaveAttribute('data-navigation-progress', 'finish')
    wait(200)
    expect(bar(container)).toHaveAttribute('data-navigation-progress', 'fade')
    wait(200)
    expect(bar(container)).toBeNull()
  })

  it('starts over when another load begins while it leaves', () => {
    const { container, rerender } = render(<NavigationProgress active delay={0} />)
    wait(50)
    rerender(<NavigationProgress active={false} delay={0} />)
    wait(200)
    rerender(<NavigationProgress active delay={0} />)
    expect(bar(container)).toHaveAttribute('data-navigation-progress', 'start')
    wait(50)
    expect(bar(container)).toHaveAttribute('data-navigation-progress', 'run')
  })

  it('leaves at once under reduced motion', () => {
    reduced = true
    const { container, rerender } = render(<NavigationProgress active delay={0} />)
    wait(50)
    expect(bar(container)?.firstElementChild).toHaveClass('motion-reduce:transition-none')
    rerender(<NavigationProgress active={false} delay={0} />)
    expect(bar(container)).toBeNull()
  })

  it('pins to the window, or to the top of its container, above a sticky page header', () => {
    const { container, rerender } = render(<NavigationProgress active delay={0} />)
    wait(1)
    expect(bar(container)).toHaveClass('fixed', 'z-[calc(var(--layer-header)+1)]')
    rerender(<NavigationProgress active delay={0} placement="container" />)
    expect(bar(container)).toHaveClass('absolute')
  })
})
