import { vi } from 'vitest'

/** Gives every element a size, since jsdom has no layout and the virtual list
 *  draws no rows in a scroller it measures as empty. The virtual list reads a
 *  scroller's client size and an item's offset size, so both are faked.
 *  Returns the restore. */
export function mockListLayout(size = 240) {
  const spies = (['offsetHeight', 'offsetWidth', 'clientHeight', 'clientWidth'] as const).map(
    (key) => vi.spyOn(HTMLElement.prototype, key, 'get').mockReturnValue(size),
  )
  return () => {
    for (const spy of spies) {
      spy.mockRestore()
    }
  }
}

/** Gives `el` a box on the page, where jsdom measures every element as empty. */
export function placeAt(el: Element, left: number, top: number, width: number, height: number) {
  el.getBoundingClientRect = () =>
    ({
      x: left,
      y: top,
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      toJSON: () => ({}),
    }) as DOMRect
}

/** Gives the page a viewport, so a popup opens on the side it asks for: jsdom's has no size,
 *  and every popup flips for room. Returns the restore. */
export function mockViewport(width = 1024, height = 768) {
  const html = document.documentElement
  Object.defineProperty(html, 'clientWidth', { configurable: true, value: width })
  Object.defineProperty(html, 'clientHeight', { configurable: true, value: height })
  return () => {
    Reflect.deleteProperty(html, 'clientWidth')
    Reflect.deleteProperty(html, 'clientHeight')
  }
}
