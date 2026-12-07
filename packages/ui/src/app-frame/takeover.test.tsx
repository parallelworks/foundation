// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type UILinkComponent, UIProvider } from '../components/Provider'
import {
  AppFrame,
  AppFrameListTakeover,
  AppFrameNavItem,
  AppFrameNavSwitch,
  AppFrameTakeover,
  AppFrameTakeoverBack,
  AppFrameTakeoverContent,
  AppFrameToggle,
  useAppFrame,
  useAppFrameNavigationPlacement,
  useAppFrameTakeover,
} from './index'

const storage = new Map<string, string>()
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, String(v)),
    removeItem: (k: string) => storage.delete(k),
    clear: () => storage.clear(),
  },
})

let mobile = true
beforeEach(() => {
  storage.clear()
  mobile = true
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: mobile, addEventListener() {}, removeEventListener() {} })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const openMenu = vi.fn()
const onOpen = vi.fn()
const onNew = vi.fn()
const onSearch = vi.fn()
const search = <AppFrameNavItem label="Search sessions" aria-haspopup="dialog" onClick={onSearch} />

function Host({
  enabled = true,
  rows = true,
  top,
  header,
  groupsStorageKey,
}: {
  enabled?: boolean
  rows?: boolean
  top?: ReactNode
  header?: ReactNode
  groupsStorageKey?: string
}) {
  const takeover = useAppFrameTakeover(enabled)
  return (
    <AppFrameTakeover value={takeover.takeover}>
      <AppFrame
        brand={
          takeover.active ? <AppFrameTakeoverBack onBack={takeover.showNavigation} /> : 'Workspace'
        }
        navigation={
          takeover.active ? takeover.navigation : <AppFrameNavItem label="Projects" href="#p" />
        }
        header={<AppFrameToggle />}
      >
        <AppFrameListTakeover
          header={header}
          newItem={{ label: 'New session', selected: false, onClick: onNew }}
          top={top}
          groups={
            rows
              ? [
                  {
                    key: 'recent',
                    label: 'Recent',
                    rows: [
                      {
                        key: 'a',
                        label: 'Flaky sign-in test',
                        time: '3h',
                        detail: 'Working',
                        selected: true,
                        onClick: onOpen,
                        menuItems: [{ label: 'Archive', onClick: () => {} }],
                      },
                      {
                        key: 'b',
                        label: 'Queue time report',
                        href: '#b',
                        selected: false,
                        menuItems: [],
                      },
                    ],
                  },
                ]
              : []
          }
          {...(groupsStorageKey ? { groupsStorageKey } : {})}
          empty={<p>No sessions yet</p>}
          openMenu={openMenu}
        >
          <p>Dialogs</p>
        </AppFrameListTakeover>
      </AppFrame>
    </AppFrameTakeover>
  )
}

function openDrawer() {
  fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
  return within(screen.getByRole('dialog'))
}

describe('AppFrame list takeover', () => {
  it("shows the page's list in place of the app's navigation", () => {
    render(<Host />)
    const drawer = openDrawer()
    expect(drawer.getByText('New session')).toBeInTheDocument()
    expect(drawer.getByText('Recent')).toBeInTheDocument()
    expect(drawer.getByText('Flaky sign-in test')).toBeInTheDocument()
    expect(drawer.getByText('Working')).toBeInTheDocument()
    expect(drawer.getByText('3h')).toBeInTheDocument()
    expect(drawer.getByRole('link', { name: 'Queue time report' })).toHaveAttribute('href', '#b')
    expect(drawer.queryByText('Projects')).not.toBeInTheDocument()
  })

  it('opens a row that is not a link by its click, and starts a new one', () => {
    render(<Host />)
    const drawer = openDrawer()
    fireEvent.click(drawer.getByText('Flaky sign-in test'))
    expect(onOpen).toHaveBeenCalledTimes(1)
    fireEvent.click(drawer.getByText('New session'))
    expect(onNew).toHaveBeenCalledTimes(1)
  })

  it("keeps each row's menu behind a button that is always there", () => {
    render(<Host />)
    const drawer = openDrawer()
    const buttons = drawer.getAllByRole('button', { name: 'More actions' })
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[0] as HTMLElement)
    expect(openMenu).toHaveBeenCalledWith(buttons[0], [
      expect.objectContaining({ label: 'Archive' }),
    ])
  })

  it("goes back to the app's navigation, staying on the page", () => {
    render(<Host />)
    const drawer = openDrawer()
    fireEvent.click(drawer.getByRole('button', { name: 'Main menu' }))
    expect(drawer.getByText('Projects')).toBeInTheDocument()
    expect(drawer.queryByText('Flaky sign-in test')).not.toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: 'Main menu' })).not.toBeInTheDocument()
  })

  it('folds a group from its heading, counts its rows, and remembers it under its key', () => {
    const { unmount } = render(<Host groupsStorageKey="sessionGroups" />)
    const drawer = openDrawer()
    const recent = drawer.getByRole('button', { name: 'Recent' })
    expect(recent).toHaveAttribute('aria-expanded', 'true')
    expect(recent).toHaveTextContent(/^Recent$/)
    fireEvent.click(recent)
    expect(recent).toHaveAttribute('aria-expanded', 'false')
    expect(recent).toHaveTextContent(/^Recent2$/)
    expect(drawer.getByRole('button', { name: 'Recent' })).toBe(recent)
    expect(drawer.queryByText('Flaky sign-in test')).not.toBeInTheDocument()
    expect(JSON.parse(storage.get('sessionGroups') ?? '')).toEqual(['recent'])
    unmount()

    render(<Host groupsStorageKey="sessionGroups" />)
    const again = openDrawer()
    expect(again.queryByText('Flaky sign-in test')).not.toBeInTheDocument()
    fireEvent.click(again.getByRole('button', { name: 'Recent' }))
    expect(again.getByText('Flaky sign-in test')).toBeInTheDocument()
    expect(JSON.parse(storage.get('sessionGroups') ?? '')).toEqual([])
  })

  it('folds the groups a conversation list folded under the same key', () => {
    storage.set('aiChatSidebarCollapsedGroups', JSON.stringify(['recent']))
    render(<Host />)
    const drawer = openDrawer()
    expect(drawer.getByRole('button', { name: 'Recent' })).toHaveAttribute('aria-expanded', 'false')
    expect(drawer.queryByText('Flaky sign-in test')).not.toBeInTheDocument()
  })

  it('says so in place of the groups when there are none', () => {
    render(<Host rows={false} />)
    const drawer = openDrawer()
    expect(drawer.getByText('No sessions yet')).toBeInTheDocument()
    expect(drawer.getByText('New session')).toBeInTheDocument()
  })

  it('shows more items under the new one, above the list', () => {
    render(<Host top={search} />)
    const drawer = openDrawer()
    const newItem = drawer.getByRole('button', { name: 'New session' })
    const item = drawer.getByRole('button', { name: 'Search sessions' })
    expect(Array.from(newItem.parentElement?.children ?? [])).toEqual([newItem, item])
    expect(
      item.compareDocumentPosition(drawer.getByText('Recent')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('keeps them above what stands in for an empty list', () => {
    render(<Host rows={false} top={search} />)
    const drawer = openDrawer()
    expect(
      drawer
        .getByRole('button', { name: 'Search sessions' })
        .compareDocumentPosition(drawer.getByText('No sessions yet')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('takes one that is a button, such as one that opens a dialog', () => {
    render(<Host top={search} />)
    const item = openDrawer().getByRole('button', { name: 'Search sessions' })
    expect(item).toHaveAttribute('aria-haspopup', 'dialog')
    fireEvent.click(item)
    expect(onSearch).toHaveBeenCalledTimes(1)
  })

  it('leaves the new item alone in its block when the host gives no more', () => {
    render(<Host />)
    const newItem = openDrawer().getByRole('button', { name: 'New session' })
    expect(newItem.parentElement).toHaveClass('space-y-1')
    expect(Array.from(newItem.parentElement?.children ?? [])).toEqual([newItem])
  })

  it("leaves the app's navigation alone when the host has not asked for the takeover", () => {
    render(<Host enabled={false} />)
    const drawer = openDrawer()
    expect(drawer.getByText('Projects')).toBeInTheDocument()
    expect(drawer.queryByText('Flaky sign-in test')).not.toBeInTheDocument()
  })

  it("renders the list's own menus and dialogs outside the navigation", () => {
    render(<Host />)
    expect(screen.getByText('Dialogs')).toBeInTheDocument()
  })

  it('shows its header above the new item', () => {
    render(<Host header={<p>Switch</p>} />)
    const drawer = openDrawer()
    expect(
      drawer
        .getByText('Switch')
        .compareDocumentPosition(drawer.getByRole('button', { name: 'New session' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})

const ROW = 32
const VIEW = 320
const LINES = '.pw-frame-nav-item, .pw-frame-nav-group-heading'

/** Lays out the navigation as a browser does: each item and group heading a line of ROW pixels,
 *  VIEW of them in view, and a scroll that can't pass the end of what is in it, and stays where
 *  that clamped it when more arrives. */
function mockNavigationLayout() {
  const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
  const rect = Element.prototype.getBoundingClientRect
  const at = new WeakMap<Element, number>()
  const isNavigation = (element: Element) => element.classList.contains('pw-frame-links')
  const end = (element: Element) => Math.max(0, element.querySelectorAll(LINES).length * ROW - VIEW)
  const box = (top: number) =>
    ({ top, bottom: top + ROW, left: 0, right: 0, x: 0, y: top, width: 0, height: ROW }) as DOMRect
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      if (!isNavigation(this)) {
        return scrollTop?.get?.call(this)
      }
      const top = Math.min(at.get(this) ?? 0, end(this))
      at.set(this, top)
      return top
    },
    set(this: HTMLElement, value: number) {
      if (!isNavigation(this)) {
        scrollTop?.set?.call(this, value)
        return
      }
      at.set(this, Math.min(Math.max(0, value), end(this)))
    },
  })
  const measure = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    if (isNavigation(this)) {
      return { ...box(0), bottom: VIEW, height: VIEW }
    }
    const navigation = this.closest('.pw-frame-links')
    if (navigation && this.matches(LINES)) {
      return box(lineTop(this) - navigation.scrollTop)
    }
    return rect.call(this)
  })
  return () => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollTop')
    measure.mockRestore()
  }
}

/** Where a line starts in what the navigation scrolls. */
function lineTop(line: Element) {
  const navigation = line.closest('.pw-frame-links')
  return [...(navigation?.querySelectorAll(LINES) ?? [])].indexOf(line) * ROW
}

const longGroups = (current: number | undefined) =>
  ['Today', 'Yesterday', 'Older'].map((label, g) => ({
    key: label.toLowerCase(),
    label,
    rows: Array.from({ length: 40 }, (_, i) => ({
      key: `${g}-${i}`,
      label: `Session ${g * 40 + i + 1}`,
      href: `#s${g * 40 + i + 1}`,
      selected: g * 40 + i + 1 === current,
      menuItems: [],
    })),
  }))

function LongList({
  dropWhileClosed,
  current,
  loading,
  renamed,
}: {
  dropWhileClosed: boolean
  current: number | undefined
  loading: boolean
  renamed: boolean
}) {
  const { isMobile, mobileOpen } = useAppFrame()
  // As a host does that draws no rows while the drawer is closed.
  const shown = !loading && (!dropWhileClosed || !isMobile || mobileOpen)
  const groups = longGroups(current)
  if (renamed && groups[0]?.rows[0]) {
    groups[0].rows[0].label = 'Renamed'
  }
  return (
    <AppFrameListTakeover
      newItem={{ label: 'New session', selected: false, onClick: onNew }}
      groups={shown ? groups : []}
      openMenu={openMenu}
    />
  )
}

function LongHost({
  dropWhileClosed = false,
  defaultExpanded = true,
  current,
  loading = false,
  renamed = false,
}: {
  dropWhileClosed?: boolean
  defaultExpanded?: boolean
  /** The session whose page is open. */
  current?: number
  /** The rows have yet to arrive. */
  loading?: boolean
  /** The first row has a new name. */
  renamed?: boolean
}) {
  const takeover = useAppFrameTakeover(true)
  return (
    <AppFrameTakeover value={takeover.takeover}>
      <AppFrame
        defaultExpanded={defaultExpanded}
        brand={takeover.active && <AppFrameTakeoverBack onBack={takeover.showNavigation} />}
        navigation={
          takeover.active ? (
            takeover.navigation
          ) : (
            <AppFrameNavItem label="Sessions" onClick={takeover.showList} />
          )
        }
        header={<AppFrameToggle />}
      >
        <input aria-label="Reply" />
        <LongList
          dropWhileClosed={dropWhileClosed}
          current={current}
          loading={loading}
          renamed={renamed}
        />
      </AppFrame>
    </AppFrameTakeover>
  )
}

/** A page's own content in the navigation, kept while the drawer is closed. */
function ContentListHost() {
  const takeover = useAppFrameTakeover(true)
  return (
    <AppFrameTakeover value={takeover.takeover}>
      <AppFrame
        navigation={takeover.active ? takeover.navigation : null}
        header={<AppFrameToggle />}
      >
        <AppFrameTakeoverContent>
          {Array.from({ length: 60 }, (_, i) => `#n${i + 1}`).map((href) => (
            <AppFrameNavItem key={href} label={`Note ${href.slice(2)}`} href={href} />
          ))}
        </AppFrameTakeoverContent>
      </AppFrame>
    </AppFrameTakeover>
  )
}

const drawnRows = () => screen.getByRole('dialog').querySelectorAll('a[href^="#s"]')
const drawerScroll = () =>
  screen.getByRole('dialog').querySelector('.pw-frame-links') as HTMLElement
const sessionRow = (n: number) => screen.getByRole('link', { name: `Session ${n}` })

describe('AppFrame list takeover with many rows', () => {
  it('draws the rows that fill the drawer as it opens, and the rest once those show', async () => {
    render(<LongHost dropWhileClosed />)
    openDrawer()
    expect(drawnRows().length).toBeGreaterThanOrEqual(Math.ceil(window.innerHeight / ROW))
    expect(drawnRows().length).toBeLessThan(120)
    await waitFor(() => expect(drawnRows()).toHaveLength(120))
  })

  it('counts every row of a folded group, and fills the drawer from the open ones after it', () => {
    storage.set('aiChatSidebarCollapsedGroups', JSON.stringify(['today']))
    render(<LongHost dropWhileClosed />)
    const drawer = openDrawer()
    expect(drawer.getByRole('button', { name: 'Today' })).toHaveTextContent(/^Today40$/)
    expect(drawnRows().length).toBeGreaterThanOrEqual(Math.ceil(window.innerHeight / ROW))
    expect(drawnRows().length).toBeLessThan(80)
  })

  it('marks the group that holds the open row in the rail, folded, before its rows are drawn', () => {
    mobile = false
    storage.set('aiChatSidebarCollapsedGroups', JSON.stringify(['older']))
    render(<LongHost defaultExpanded={false} current={111} />)
    expect(screen.getByRole('button', { name: 'Older' })).toHaveAttribute('data-selected')
    expect(screen.getByRole('button', { name: 'Today' })).not.toHaveAttribute('data-selected')
  })

  it('leaves the rows it drew alone as the rest arrive', async () => {
    const renders = new Map<string, number>()
    const CountingLink: UILinkComponent = ({ href, ...rest }) => {
      renders.set(href, (renders.get(href) ?? 0) + 1)
      return <a href={href} {...rest} />
    }
    render(
      <UIProvider slots={{ link: CountingLink }}>
        <LongHost dropWhileClosed />
      </UIProvider>,
    )
    openDrawer()
    const first = renders.get('#s1')
    expect(first).toBeGreaterThan(0)
    await waitFor(() => expect(drawnRows()).toHaveLength(120))
    expect(renders.get('#s1')).toBe(first)
  })

  describe('scrolled', () => {
    let restoreLayout: () => void
    beforeEach(() => {
      restoreLayout = mockNavigationLayout()
    })
    afterEach(() => restoreLayout())

    async function scrollAndClose(top: number, clampAsItCloses: boolean) {
      const scroller = drawerScroll()
      await waitFor(() => expect(drawnRows()).toHaveLength(120))
      scroller.scrollTop = top
      fireEvent.scroll(scroller)
      expect(scroller.scrollTop).toBe(top)
      fireEvent.click(screen.getByRole('button', { name: 'Close navigation' }))
      if (clampAsItCloses) {
        // The rows are gone while the drawer slides away, and the browser says so as it clamps.
        expect(scroller.isConnected).toBe(true)
        expect(scroller.scrollTop).toBe(0)
        fireEvent.scroll(scroller)
      }
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    }

    it('opens the drawer again where the reader left its list', async () => {
      render(<LongHost />)
      openDrawer()
      await scrollAndClose(2000, false)
      openDrawer()
      expect(drawerScroll().scrollTop).toBe(2000)
    })

    it('opens there, with the rows there drawn, when the host draws none while it is closed', async () => {
      render(<LongHost dropWhileClosed />)
      openDrawer()
      await scrollAndClose(2000, true)
      openDrawer()
      expect(drawerScroll().scrollTop).toBe(2000)
      expect(drawnRows().length).toBeLessThan(120)
    })

    it('brings the current row into view on the first open, drawn, by the least scroll', async () => {
      render(<LongHost dropWhileClosed current={100} />)
      openDrawer()
      const opened = drawerScroll().scrollTop
      expect(opened).toBe(lineTop(sessionRow(100)) + ROW - VIEW)
      expect(drawnRows().length).toBeLessThan(120)
      // Nothing moves as the rest arrive.
      await waitFor(() => expect(drawnRows()).toHaveLength(120))
      expect(drawerScroll().scrollTop).toBe(opened)
      expect(lineTop(sessionRow(100)) + ROW - VIEW).toBe(opened)
    })

    it('leaves the list where the reader left it while the current row is in view there', async () => {
      render(<LongHost dropWhileClosed current={100} />)
      openDrawer()
      const top = lineTop(sessionRow(100)) - 4 * ROW
      await scrollAndClose(top, true)
      openDrawer()
      expect(drawerScroll().scrollTop).toBe(top)
    })

    it('scrolls the least that shows the current row when the reader left it below', async () => {
      render(<LongHost dropWhileClosed current={100} />)
      openDrawer()
      await scrollAndClose(1000, true)
      openDrawer()
      expect(drawerScroll().scrollTop).toBe(lineTop(sessionRow(100)) + ROW - VIEW)
    })

    it('scrolls the least that shows the current row when the reader left it above', async () => {
      render(<LongHost dropWhileClosed current={20} />)
      openDrawer()
      await scrollAndClose(2000, true)
      openDrawer()
      expect(drawerScroll().scrollTop).toBe(lineTop(sessionRow(20)))
    })

    it("opens a page's own content again where the reader left it", async () => {
      render(<ContentListHost />)
      openDrawer()
      const scroller = drawerScroll()
      scroller.scrollTop = 1000
      fireEvent.scroll(scroller)
      fireEvent.click(screen.getByRole('button', { name: 'Close navigation' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      openDrawer()
      expect(drawerScroll().scrollTop).toBe(1000)
    })

    it('opens where the reader left it when the rows arrive after the drawer opens', async () => {
      const { rerender } = render(<LongHost dropWhileClosed current={100} />)
      openDrawer()
      const top = lineTop(sessionRow(100)) - 4 * ROW
      await scrollAndClose(top, true)
      rerender(<LongHost dropWhileClosed current={100} loading />)
      openDrawer()
      expect(drawnRows()).toHaveLength(0)
      rerender(<LongHost dropWhileClosed current={100} />)
      expect(drawerScroll().scrollTop).toBe(top)
    })

    it('leaves the list where the reader scrolls it as its rows change', async () => {
      const { rerender } = render(<LongHost current={100} />)
      openDrawer()
      const scroller = drawerScroll()
      await waitFor(() => expect(drawnRows()).toHaveLength(120))
      scroller.scrollTop = 0
      fireEvent.scroll(scroller)
      rerender(<LongHost current={100} renamed />)
      expect(screen.getByRole('link', { name: 'Renamed' })).toBeInTheDocument()
      expect(scroller.scrollTop).toBe(0)
    })

    it('shows the heading of a folded group that holds the current row, and leaves it folded', async () => {
      storage.set('aiChatSidebarCollapsedGroups', JSON.stringify(['older']))
      render(<LongHost dropWhileClosed current={100} />)
      openDrawer()
      const older = screen.getByRole('button', { name: 'Older' })
      expect(older).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('link', { name: 'Session 100' })).not.toBeInTheDocument()
      const opened = drawerScroll().scrollTop
      expect(opened).toBe(lineTop(older) + ROW - VIEW)
      // The rows above it were there as it opened, so it stays where it showed.
      await waitFor(() => expect(drawnRows()).toHaveLength(80))
      expect(lineTop(older) + ROW - VIEW).toBe(opened)
      expect(drawerScroll().scrollTop).toBe(opened)
    })

    it('leaves focus where the drawer puts it', async () => {
      render(<LongHost dropWhileClosed current={100} />)
      openDrawer()
      expect(drawerScroll().scrollTop).toBeGreaterThan(0)
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Close navigation' })).toHaveFocus(),
      )
      expect(sessionRow(100)).not.toHaveFocus()
    })

    it('leaves focus in the page as the list comes into a wide navigation', () => {
      mobile = false
      render(<LongHost current={100} />)
      fireEvent.click(screen.getByRole('button', { name: 'Main menu' }))
      const reply = screen.getByRole('textbox', { name: 'Reply' })
      reply.focus()
      fireEvent.click(screen.getByRole('button', { name: 'Sessions' }))
      const navigation = screen
        .getByRole('complementary')
        .querySelector('.pw-frame-links') as HTMLElement
      expect(navigation.scrollTop).toBe(lineTop(sessionRow(100)) + ROW - VIEW)
      expect(reply).toHaveFocus()
    })
  })
})

function Placement() {
  const placement = useAppFrameNavigationPlacement()
  return (
    <>
      <p>{placement ? `in the navigation, ${placement.collapsed ? 'rail' : 'open'}` : 'away'}</p>
      {placement && (
        <>
          <input aria-label="Search the list" />
          <button type="button" onClick={placement.reveal}>
            Reveal
          </button>
          <button type="button" onClick={placement.closeNavigation}>
            Done
          </button>
        </>
      )}
    </>
  )
}

function NarrowToggle() {
  return useAppFrame().isMobile ? <AppFrameToggle /> : null
}

function ContentHost({
  defaultExpanded = true,
  page = true,
}: {
  defaultExpanded?: boolean
  /** The page with the content is showing. */
  page?: boolean
}) {
  const takeover = useAppFrameTakeover(true)
  return (
    <AppFrameTakeover value={takeover.takeover}>
      <AppFrame
        defaultExpanded={defaultExpanded}
        brand={
          takeover.active ? <AppFrameTakeoverBack onBack={takeover.showNavigation} /> : 'Workspace'
        }
        navigation={
          takeover.active ? (
            takeover.navigation
          ) : (
            <AppFrameNavItem label="Sessions" onClick={takeover.showList} />
          )
        }
        header={<NarrowToggle />}
        footer={({ isMobile }) => !isMobile && <AppFrameToggle />}
      >
        {page && (
          <AppFrameTakeoverContent>
            <Placement />
          </AppFrameTakeoverContent>
        )}
        <Placement />
      </AppFrame>
    </AppFrameTakeover>
  )
}

describe('AppFrame takeover content', () => {
  beforeEach(() => {
    mobile = false
  })

  it("renders in the frame's navigation beside the page, and tells what it renders so", () => {
    render(<ContentHost />)
    const nav = within(screen.getByRole('complementary'))
    expect(nav.getByText('in the navigation, open')).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByText('away')).toBeInTheDocument()
  })

  it('tells it the navigation is the rail when the frame collapses', () => {
    render(<ContentHost />)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.getByText('in the navigation, rail')).toBeInTheDocument()
  })

  it("leaves for the app's navigation and comes back to the list", () => {
    render(<ContentHost />)
    fireEvent.click(screen.getByRole('button', { name: 'Main menu' }))
    expect(screen.queryByText(/in the navigation/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sessions' }))
    expect(screen.getByText('in the navigation, open')).toBeInTheDocument()
  })

  it("keeps what it holds through a visit to the app's navigation", () => {
    render(<ContentHost />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search the list' }), {
      target: { value: 'flaky' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Main menu' }))
    expect(screen.queryByRole('textbox', { name: 'Search the list' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sessions' }))
    expect(screen.getByRole('textbox', { name: 'Search the list' })).toHaveValue('flaky')
  })

  it("shows the page's list again when the reader comes back to the page", () => {
    const { rerender } = render(<ContentHost />)
    fireEvent.click(screen.getByRole('button', { name: 'Main menu' }))
    rerender(<ContentHost page={false} />)
    rerender(<ContentHost />)
    expect(screen.getByText('in the navigation, open')).toBeInTheDocument()
  })

  it('reveals itself out of the rail', () => {
    render(<ContentHost defaultExpanded={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }))
    expect(screen.getByText('in the navigation, open')).toBeInTheDocument()
  })

  it('closes the drawer it is in on a pick that leaves the page where it is', () => {
    mobile = true
    render(<ContentHost />)
    const toggle = screen.getByRole('button', { name: 'Open navigation' })
    expect(screen.queryByText('in the navigation, open')).not.toBeInTheDocument()
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows Main menu as its arrow alone in the rail, named by its label', () => {
    render(<ContentHost defaultExpanded={false} />)
    const back = screen.getByRole('button', { name: 'Main menu' })
    expect(back).not.toHaveTextContent('Main menu')
  })
})

describe('AppFrameNavSwitch', () => {
  beforeEach(() => {
    mobile = false
  })

  const items = [
    { href: '#sessions', label: 'Sessions', icon: <svg />, selected: true, badge: '2' },
    { href: '#notes', label: 'Notes', icon: <svg />, selected: false },
  ]

  it('links to each place side by side, marking the one showing as the page', () => {
    render(
      <AppFrame navigation={<AppFrameNavSwitch label="Lists" items={items} />}>{null}</AppFrame>,
    )
    const lists = within(screen.getByRole('navigation', { name: 'Lists' }))
    const sessions = lists.getByRole('link', { name: 'Sessions 2' })
    expect(sessions).toHaveAttribute('href', '#sessions')
    expect(sessions).toHaveAttribute('aria-current', 'page')
    expect(lists.getByRole('link', { name: 'Notes' })).not.toHaveAttribute('aria-current')
  })

  it("shows the navigation's icon items in the rail, still named and marked", () => {
    render(
      <AppFrame
        defaultExpanded={false}
        navigation={<AppFrameNavSwitch label="Lists" items={items} />}
      >
        {null}
      </AppFrame>,
    )
    const lists = within(screen.getByRole('navigation', { name: 'Lists' }))
    const sessions = lists.getByRole('link', { name: 'Sessions 2' })
    expect(sessions).toHaveClass('pw-frame-nav-item')
    expect(sessions).toHaveAttribute('aria-current', 'page')
  })
})
