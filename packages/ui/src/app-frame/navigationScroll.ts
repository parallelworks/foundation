import { createContext } from 'react'

/** Where the reader left the navigation's scroll, for content that arrives in it after it opens. */
export interface NavigationScroll {
  /** The scroll the navigation opens at. */
  top: () => number
  /** Puts the navigation back where the reader left it, once what it scrolls is in it. */
  restore: () => void
  /** Restores, then scrolls the least that shows `element` whole, if it is in the navigation. */
  reveal: (element: Element | null) => void
  /** The navigation is a phone's drawer. */
  inDrawer: () => boolean
}

export const NavigationScrollContext = createContext<NavigationScroll>({
  top: () => 0,
  restore: () => {},
  reveal: () => {},
  inDrawer: () => false,
})
