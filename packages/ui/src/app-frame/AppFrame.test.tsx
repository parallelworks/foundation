// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionMenu } from '../components/ActionMenu'
import { CountBadge } from '../components/StatusBadge'
import { AppFrame, AppFrameNavGroup, AppFrameNavItem, AppFrameToggle } from './index'

let mobile = false
beforeEach(() => {
  mobile = false
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: mobile, addEventListener() {}, removeEventListener() {} })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const navigation = (
  <nav aria-label="Primary">
    <AppFrameNavItem label="Projects" icon={<span>P</span>} href="#projects" selected />
    <AppFrameNavItem label="Settings" icon={<span>S</span>} />
  </nav>
)
const props = {
  navigation,
  header: <AppFrameToggle />,
  children: <button type="button">Content action</button>,
}

function pointer(element: Element, type: string, clientX: number, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  fireEvent(element, event)
}

function startResize() {
  const splitter = screen.getByRole('separator')
  Object.defineProperty(splitter, 'setPointerCapture', { value: vi.fn() })
  pointer(splitter, 'pointerdown', 240)
  return splitter
}

describe('AppFrame', () => {
  it('collapses into a named icon rail without removing navigation links', () => {
    render(<AppFrame {...props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '64')
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('aria-current', 'page')
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '240')
  })
  it('runs a bar along the top of the content while the next page loads', () => {
    vi.useFakeTimers()
    try {
      const { container, rerender } = render(<AppFrame {...props} navigating />)
      act(() => {
        vi.advanceTimersByTime(200)
      })
      const bar = container.querySelector(
        '.pw-frame-surface > .pw-frame-progress > [data-navigation-progress]',
      )
      expect(bar).toHaveAttribute('aria-hidden', 'true')
      expect(bar).toHaveClass('absolute')
      rerender(<AppFrame {...props} navigating={false} />)
      // It runs to the end, then fades: each step sets its timer once the last has drawn.
      for (const ms of [200, 200]) {
        act(() => {
          vi.advanceTimersByTime(ms)
        })
      }
      expect(container.querySelector('[data-navigation-progress]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
  it('holds no bar for a host that never says it is navigating', () => {
    const { container } = render(<AppFrame {...props} />)
    expect(container.querySelector('.pw-frame-progress')).toBeNull()
  })
  it('resizes with the keyboard, bounds widths, and reopens a collapsed rail', () => {
    render(<AppFrame {...props} defaultWidth={184} minWidth={168} maxWidth={320} />)
    const splitter = screen.getByRole('separator')
    for (const [key, width] of [
      ['Home', '168'],
      ['ArrowLeft', '64'],
      ['ArrowRight', '168'],
      ['End', '320'],
      ['ArrowRight', '320'],
    ]) {
      fireEvent.keyDown(splitter, { key })
      expect(splitter).toHaveAttribute('aria-valuenow', width)
    }
  })
  it('reports controlled changes and keeps the host value authoritative', () => {
    const onWidthChange = vi.fn(),
      onExpandedChange = vi.fn()
    render(
      <AppFrame
        {...props}
        width={260}
        expanded
        onWidthChange={onWidthChange}
        onExpandedChange={onExpandedChange}
      />,
    )
    fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowRight' })
    expect(onWidthChange).toHaveBeenCalledWith(276)
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '260')
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(onExpandedChange).toHaveBeenCalledWith(false)
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
  })
  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
    'previews a drag locally and commits its width once on %s',
    (end) => {
      const onWidthChange = vi.fn()
      render(<AppFrame {...props} onWidthChange={onWidthChange} />)
      const splitter = startResize()
      pointer(splitter, 'pointermove', 280)
      pointer(splitter, 'pointermove', 320)
      expect(splitter).toHaveAttribute('aria-valuenow', '320')
      expect(onWidthChange).not.toHaveBeenCalled()
      pointer(splitter, end, 320)
      pointer(splitter, 'lostpointercapture', 320)
      expect(onWidthChange).toHaveBeenCalledExactlyOnceWith(320)
      expect(splitter).toHaveAttribute('aria-valuenow', '320')
    },
  )
  it('ignores a second pointer while resizing', () => {
    render(<AppFrame {...props} />)
    const splitter = startResize()
    pointer(splitter, 'pointermove', 280)
    pointer(splitter, 'pointermove', 380, 2)
    pointer(splitter, 'pointerup', 380, 2)
    expect(splitter).toHaveAttribute('aria-valuenow', '280')
    pointer(splitter, 'pointermove', 300)
    pointer(splitter, 'pointerup', 300)
    expect(splitter).toHaveAttribute('aria-valuenow', '300')
  })
  it('ends an interrupted drag when the resize handle is removed', () => {
    const view = render(<AppFrame {...props} />)
    const splitter = startResize()
    pointer(splitter, 'pointermove', 280)
    view.rerender(<AppFrame {...props} resizable={false} />)
    view.rerender(<AppFrame {...props} />)
    expect(screen.getByRole('complementary')).not.toHaveAttribute('data-resizing')
    const restored = screen.getByRole('separator')
    const width = restored.getAttribute('aria-valuenow')
    pointer(restored, 'pointermove', 350)
    expect(restored).toHaveAttribute('aria-valuenow', width)
  })
  it('ends an interrupted drag when navigation switches to mobile', () => {
    const view = render(<AppFrame {...props} />)
    const splitter = startResize()
    pointer(splitter, 'pointermove', 280)
    mobile = true
    view.rerender(<AppFrame {...props} mobileBreakpoint={1000} />)
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    mobile = false
    view.rerender(<AppFrame {...props} />)
    expect(screen.getByRole('complementary')).not.toHaveAttribute('data-resizing')
    const restored = screen.getByRole('separator')
    const width = restored.getAttribute('aria-valuenow')
    pointer(restored, 'pointermove', 350)
    expect(restored).toHaveAttribute('aria-valuenow', width)
  })
  it('moves focus to content without changing a hash route', () => {
    render(<AppFrame {...props} />)
    fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }))
    expect(screen.getByRole('main')).toHaveFocus()
    expect(window.location.hash).toBe('')
  })
  it('opens a mobile dialog, closes on navigation, and restores focus', async () => {
    mobile = true
    render(<AppFrame {...props} defaultExpanded={false} />)
    const trigger = screen.getByRole('button', { name: 'Open navigation' })
    expect(screen.queryByRole('link', { name: 'Projects' })).not.toBeInTheDocument()
    act(() => trigger.focus())
    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'Main navigation' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveTextContent('Settings')
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())
  })
  it('closes the drawer when the host changes route', async () => {
    mobile = true
    const view = render(<AppFrame {...props} navigationKey="projects" />)
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    await screen.findByRole('dialog')
    view.rerender(<AppFrame {...props} navigationKey="settings" />)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
  it('uses the chosen sidebar width for mobile navigation', async () => {
    mobile = true
    render(<AppFrame {...props} width={208} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    expect(await screen.findByRole('dialog')).toHaveStyle({ width: '208px' })
  })
  it('contains the mobile overlay below the banner and beside the page', async () => {
    mobile = true
    const view = render(<AppFrame {...props} banner={<div>Service notice</div>} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    const dialog = await screen.findByRole('dialog')
    const body = view.container.querySelector('.pw-frame-body')!
    expect(body).toContainElement(dialog)
    expect(body).toContainElement(view.container.querySelector('.pw-frame-backdrop') as HTMLElement)
    expect(body).not.toContainElement(screen.getByText('Service notice'))
  })
  it('preserves mobile navigation scroll until its section changes', async () => {
    mobile = true
    const view = render(
      <AppFrame {...props} navigationKey="projects/one" navigationResetKey="projects" />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    await screen.findByRole('dialog')
    const scroll = view.container.querySelector('.pw-frame-links')!
    scroll.scrollTop = 480
    fireEvent.scroll(scroll)
    view.rerender(
      <AppFrame {...props} navigationKey="projects/two" navigationResetKey="projects" />,
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    await screen.findByRole('dialog')
    expect(view.container.querySelector('.pw-frame-links')!.scrollTop).toBe(480)
    view.rerender(<AppFrame {...props} navigationKey="settings" navigationResetKey="settings" />)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    await screen.findByRole('dialog')
    expect(view.container.querySelector('.pw-frame-links')!.scrollTop).toBe(0)
  })
  it('dismisses a nested menu when a route change closes mobile navigation', async () => {
    mobile = true
    const footer = <ActionMenu label="Account" items={[{ label: 'Settings', onClick: () => {} }]} />
    const view = render(<AppFrame {...props} footer={footer} navigationKey="projects" />)
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    await screen.findByRole('menu')
    view.rerender(<AppFrame {...props} footer={footer} navigationKey="settings" />)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  })
  it.each([true, false])('announces new-tab links when expanded is %s', (expanded) => {
    render(
      <AppFrame
        {...props}
        defaultExpanded={expanded}
        navigation={
          <AppFrameNavItem
            label="Documentation"
            icon={<span>D</span>}
            href="https://example.com/docs"
            target="_blank"
          />
        }
      />,
    )
    expect(
      screen.getByRole('link', { name: /Documentation.*opens in (a )?new tab/i }),
    ).toBeInTheDocument()
  })
  it('keeps navigation scroll within a section and resets it when sections change', () => {
    const view = render(
      <AppFrame {...props} navigationKey="/projects/one" navigationResetKey="projects" />,
    )
    const scroll = view.container.querySelector('.pw-frame-links')!
    const scrollTo = vi.fn()
    Object.defineProperty(scroll, 'scrollTo', { value: scrollTo })
    view.rerender(
      <AppFrame {...props} navigationKey="/projects/two" navigationResetKey="projects" />,
    )
    expect(scrollTo).not.toHaveBeenCalled()
    view.rerender(<AppFrame {...props} navigationKey="/settings" navigationResetKey="settings" />)
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
  })
  it.each([false, true])(
    'passes host attributes and events to navigation (mobile: %s)',
    async (isMobile) => {
      mobile = isMobile
      const onContextMenu = vi.fn()
      render(
        <AppFrame
          {...props}
          sidebarProps={{
            'aria-label': 'Workspace navigation',
            onContextMenu,
            className: 'host-navigation',
          }}
        />,
      )
      if (isMobile) fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
      const navigation = isMobile
        ? await screen.findByRole('dialog')
        : screen.getByRole('complementary')
      expect(navigation).toHaveClass('host-navigation')
      fireEvent.contextMenu(navigation)
      expect(onContextMenu).toHaveBeenCalledOnce()
    },
  )
  it('puts other attributes on the item, and its action beside the link rather than in it', () => {
    const onContextMenu = vi.fn()
    render(
      <AppFrame
        {...props}
        navigation={
          <AppFrameNavItem
            label="Pinned"
            icon={<span>P</span>}
            href="#pinned"
            draggable={false}
            onContextMenu={onContextMenu}
            action={<button type="button">Unpin</button>}
          />
        }
      />,
    )
    const link = screen.getByRole('link', { name: 'Pinned' })
    expect(link).toHaveAttribute('draggable', 'false')
    fireEvent.contextMenu(link)
    expect(onContextMenu).toHaveBeenCalledOnce()
    expect(link).not.toContainElement(screen.getByRole('button', { name: 'Unpin' }))
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.queryByRole('button', { name: 'Unpin' })).not.toBeInTheDocument()
  })
  it('folds a group under its heading and reports the change', () => {
    const onOpenChange = vi.fn()
    render(
      <AppFrame
        {...props}
        navigation={
          <AppFrameNavGroup label="Compute" onOpenChange={onOpenChange}>
            <AppFrameNavItem label="Clusters" icon={<span>C</span>} href="#clusters" />
          </AppFrameNavGroup>
        }
      />,
    )
    const heading = screen.getByRole('button', { name: 'Compute' })
    expect(heading).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(heading)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByRole('link', { name: 'Clusters' })).not.toBeInTheDocument()
  })
  it('shows how many items a group holds while it is folded, outside its name', () => {
    render(
      <AppFrame
        {...props}
        navigation={
          <AppFrameNavGroup label="Compute" count={2} defaultOpen={false}>
            <AppFrameNavItem label="Clusters" href="#clusters" />
            <AppFrameNavItem label="Storage" href="#storage" />
          </AppFrameNavGroup>
        }
      />,
    )
    const heading = screen.getByRole('button', { name: 'Compute' })
    expect(heading).toHaveTextContent(/^Compute2$/)
    fireEvent.click(heading)
    expect(heading).toHaveAttribute('aria-expanded', 'true')
    expect(heading).toHaveTextContent(/^Compute$/)
    fireEvent.click(heading)
    expect(heading).toHaveTextContent(/^Compute2$/)
  })
  it('opens a collapsed group beside the rail with its items labeled', async () => {
    render(
      <AppFrame
        {...props}
        defaultExpanded={false}
        navigation={
          <AppFrameNavGroup label="Compute" icon={<span>C</span>} selected>
            <AppFrameNavItem label="Clusters" icon={<span>C</span>} href="#clusters" selected />
          </AppFrameNavGroup>
        }
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Compute' })
    expect(trigger).toHaveAttribute('data-selected')
    fireEvent.click(trigger)
    const link = await screen.findByRole('link', { name: 'Clusters' })
    expect(link).toHaveTextContent('Clusters')
    expect(link.querySelector('.sr-only')).toBeNull()
    fireEvent.click(link)
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Clusters' })).toBeNull())
  })
  it('puts other attributes on a group heading, and its action beside the heading', () => {
    const onContextMenu = vi.fn()
    render(
      <AppFrame
        {...props}
        navigation={
          <AppFrameNavGroup
            label="Teams"
            onContextMenu={onContextMenu}
            action={<button type="button">Create team</button>}
          >
            <AppFrameNavItem label="Design" href="#design" />
          </AppFrameNavGroup>
        }
      />,
    )
    const heading = screen.getByRole('button', { name: 'Teams' })
    fireEvent.contextMenu(heading)
    expect(onContextMenu).toHaveBeenCalledOnce()
    expect(heading).not.toContainElement(screen.getByRole('button', { name: 'Create team' }))
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.queryByRole('button', { name: 'Create team' })).not.toBeInTheDocument()
  })
  it('shows a nested group as a row that folds its items', () => {
    render(
      <AppFrame
        {...props}
        navigation={
          <AppFrameNavGroup label="Teams" collapsible={false}>
            <AppFrameNavGroup label="Design" icon={<span>D</span>}>
              <AppFrameNavItem label="Issues" href="#issues" />
            </AppFrameNavGroup>
          </AppFrameNavGroup>
        }
      />,
    )
    const row = screen.getByRole('button', { name: 'Design' })
    expect(row).toHaveClass('pw-frame-nav-item')
    expect(row).toHaveTextContent('D')
    fireEvent.click(row)
    expect(screen.queryByRole('link', { name: 'Issues' })).not.toBeInTheDocument()
  })
  it('links a group to its own page, and folds it from a separate toggle', () => {
    render(
      <AppFrame
        {...props}
        navigation={
          <AppFrameNavGroup label="Guides" href="#guides" current>
            <AppFrameNavItem label="Setup" href="#setup" />
          </AppFrameNavGroup>
        }
      />,
    )
    const page = screen.getByRole('link', { name: 'Guides' })
    expect(page).toHaveAttribute('aria-current', 'page')
    const toggle = screen.getByRole('button', { name: 'Guides' })
    expect(page).not.toContainElement(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(toggle)
    expect(screen.queryByRole('link', { name: 'Setup' })).not.toBeInTheDocument()
    expect(page).toBeInTheDocument()
  })
  it("leads a rail group's flyout with the group's own page", async () => {
    render(
      <AppFrame
        {...props}
        defaultExpanded={false}
        navigation={
          <AppFrameNavGroup label="Guides" icon={<span>G</span>} href="#guides">
            <AppFrameNavItem label="Setup" href="#setup" />
          </AppFrameNavGroup>
        }
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Guides' }))
    const setup = await screen.findByRole('link', { name: 'Setup' })
    const flyout = setup.closest('.pw-frame-nav-flyout') as HTMLElement
    expect(
      within(flyout)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['GGuides', 'Setup'])
  })
  it('shows a second line under the label, and the first letter in the rail without an icon', () => {
    render(
      <AppFrame
        {...props}
        navigation={<AppFrameNavItem label="Build" detail="Running" href="#build" />}
      />,
    )
    expect(screen.getByRole('link', { name: 'Build' })).toHaveAccessibleDescription('Running')
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    const link = screen.getByRole('link', { name: 'Build' })
    expect(link).toHaveTextContent('B')
    expect(link).not.toHaveTextContent('Running')
  })
  it('reads a count with the label, beside a second line and in the rail', () => {
    render(
      <AppFrame
        {...props}
        navigation={
          <>
            <AppFrameNavItem
              label="Inbox"
              badge={<CountBadge count={3} label="unread" />}
              href="#inbox"
            />
            <AppFrameNavItem
              label="Build"
              detail="Running"
              badge={<CountBadge count={2} label="failing" />}
              href="#build"
            />
          </>
        }
      />,
    )
    expect(screen.getByRole('link', { name: /^Inbox 3 ?unread$/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Build 2 ?failing$/ })).toHaveAccessibleDescription(
      'Running',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    const inbox = screen.getByRole('link', { name: /^Inbox 3 ?unread$/ })
    expect(within(inbox).getByText('3').parentElement).toHaveClass('sr-only')
  })
})
