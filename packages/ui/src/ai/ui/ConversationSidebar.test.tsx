// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import {
  AppFrame,
  AppFrameTakeover,
  AppFrameTakeoverContent,
  AppFrameToggle,
  useAppFrameTakeover,
} from '../../app-frame/index'
import { planRemoval, removalTarget } from '../../components/focusAfterRemoval'
import { ConversationSidebar, type ConversationSidebarGroup } from './ConversationSidebar'
import { SidebarRailItem, SidebarRow } from './sidebar'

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

interface Item {
  id: string
  title: string
}

const item = (id: string): Item => ({ id, title: `Item ${id}` })

const groups: ConversationSidebarGroup<Item>[] = [
  { key: 'waiting', label: 'Waiting', tone: 'attention', items: [item('a')] },
  { key: 'rest', label: 'Rest', items: [item('b'), item('c')] },
]

function Sidebar(
  props: Partial<Parameters<typeof ConversationSidebar<Item>>[0]> & { collapsed?: boolean },
) {
  return (
    <ConversationSidebar<Item>
      label="Items"
      collapsed={false}
      onToggle={() => {}}
      toggleLabels={{ open: 'Open', close: 'Close' }}
      groups={groups}
      getKey={(i) => i.id}
      renderRow={(i) => <li>{i.title}</li>}
      {...props}
    />
  )
}

const linked = (i: Item) => (
  <li>
    <a href={`#${i.id}`}>{i.title}</a>
  </li>
)

const panel = () => screen.getByRole('complementary', { name: 'Items' })
const keyDown = (key: string) => fireEvent.keyDown(document, { key, metaKey: true, altKey: true })

beforeEach(() => storage.clear())

describe('ConversationSidebar', () => {
  it('lists each group under its heading, in order', () => {
    render(<Sidebar />)
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Waiting', 'Rest'])
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Item a',
      'Item b',
      'Item c',
    ])
  })

  it('shows the placeholder when there are no groups, and nothing of it otherwise', () => {
    const { rerender } = render(<Sidebar groups={[]} placeholder={<p>Nothing yet</p>} />)
    expect(screen.getByText('Nothing yet')).toBeInTheDocument()
    rerender(<Sidebar placeholder={<p>Nothing yet</p>} />)
    expect(screen.queryByText('Nothing yet')).not.toBeInTheDocument()
  })

  it('shows skeleton rows instead of the list while loading', () => {
    render(<Sidebar loading />)
    expect(screen.queryByText('Item a')).not.toBeInTheDocument()
    expect(screen.getByRole('status').querySelectorAll('[aria-hidden="true"]')).toHaveLength(5)
  })

  // jsdom resolves no colors, so this compares the classes that set them.
  it('draws its skeleton rows in a color other than the panel under them', () => {
    render(<Sidebar loading />)
    const background = (el: Element) => el.className.split(' ').filter((c) => c.startsWith('bg-'))
    const surface = background(panel())
    expect(surface).toHaveLength(1)
    for (const row of screen.getByRole('status').querySelectorAll('[aria-hidden="true"]')) {
      expect(background(row)).toHaveLength(1)
      expect(background(row)).not.toEqual(surface)
    }
  })

  it('swaps the list for the rail while collapsed', () => {
    render(<Sidebar collapsed rail={<li>dot</li>} />)
    expect(screen.getByText('dot')).toBeInTheDocument()
    expect(screen.queryByText('Item a')).not.toBeInTheDocument()
    expect(panel().style.width).toBe('48px')
  })

  it('keeps a fixed width and no handle without resize', () => {
    render(<Sidebar />)
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    expect(panel().style.width).toBe('256px')
  })

  it('stores the width under its own key', () => {
    storage.set('itemsWidth', '300')
    render(<Sidebar resize={{ storageKey: 'itemsWidth', label: 'Resize', hint: 'Drag' }} />)
    expect(panel().style.width).toBe('300px')
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize' }), { key: 'ArrowRight' })
    expect(panel().style.width).toBe('316px')
    expect(storage.get('itemsWidth')).toBe('316')
  })

  it('opens in a drawer at full width, with no rail or handle, and closes from it', async () => {
    const onClose = vi.fn()
    render(
      <Sidebar
        collapsed
        rail={<li>dot</li>}
        resize={{ storageKey: 'itemsWidth', label: 'Resize', hint: 'Drag' }}
        drawer={{ open: true, onClose, label: 'Items drawer' }}
      />,
    )
    expect(await screen.findByText('Item a')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Items drawer' })).toBeInTheDocument()
    expect(screen.queryByText('dot')).not.toBeInTheDocument()
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    expect(panel().style.width).toBe('100%')
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Items drawer' }), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('cycles through the items in list order and wraps', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<Sidebar cycle={{ current: groups[1]?.items[1], onSelect }} />)
    keyDown('ArrowDown')
    expect(onSelect).toHaveBeenLastCalledWith(groups[0]?.items[0])
    keyDown('ArrowUp')
    expect(onSelect).toHaveBeenLastCalledWith(groups[1]?.items[0])

    rerender(<Sidebar cycle={{ current: undefined, onSelect }} />)
    keyDown('ArrowUp')
    expect(onSelect).toHaveBeenLastCalledWith(groups[1]?.items[1])
  })

  it('ignores arrows without both modifiers, and cycles nothing without cycle', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<Sidebar cycle={{ current: undefined, onSelect }} />)
    fireEvent.keyDown(document, { key: 'ArrowDown', metaKey: true })
    expect(onSelect).not.toHaveBeenCalled()
    rerender(<Sidebar />)
    keyDown('ArrowDown')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('folds a group from its heading, counts its rows, and remembers it under its key', () => {
    const { unmount } = render(<Sidebar groupsStorageKey="itemsGroups" />)
    const rest = screen.getByRole('button', { name: 'Rest' })
    expect(rest).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(rest)
    expect(rest).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Item b')).not.toBeInTheDocument()
    expect(document.getElementById(rest.getAttribute('aria-controls') ?? '')).not.toBeVisible()
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Waiting', 'Rest2'])
    expect(JSON.parse(storage.get('itemsGroups') ?? '')).toEqual(['rest'])
    unmount()

    render(<Sidebar groupsStorageKey="itemsGroups" />)
    expect(screen.queryByText('Item b')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rest' }))
    expect(screen.getByText('Item b')).toBeInTheDocument()
    expect(JSON.parse(storage.get('itemsGroups') ?? '')).toEqual([])
  })

  it('ignores a stored value that is not a list of keys', () => {
    storage.set('aiChatSidebarCollapsedGroups', JSON.stringify({ rest: true }))
    render(<Sidebar />)
    expect(screen.getByText('Item b')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Waiting' }))
    expect(JSON.parse(storage.get('aiChatSidebarCollapsedGroups') ?? '')).toEqual(['waiting'])
  })

  it('moves focus on from a removed group’s last row to the next group’s row, past its heading', () => {
    const { rerender } = render(<Sidebar renderRow={linked} />)
    const plan = planRemoval(screen.getByRole('link', { name: 'Item a' }).closest('li') as Element)
    rerender(<Sidebar renderRow={linked} groups={groups.slice(1)} />)
    expect(removalTarget(plan)).toBe(screen.getByRole('link', { name: 'Item b' }))
  })

  it('moves focus on to the next group’s heading when that group is folded', () => {
    const { rerender } = render(<Sidebar renderRow={linked} />)
    fireEvent.click(screen.getByRole('button', { name: 'Rest' }))
    const plan = planRemoval(screen.getByRole('link', { name: 'Item a' }).closest('li') as Element)
    rerender(<Sidebar renderRow={linked} groups={groups.slice(1)} />)
    expect(removalTarget(plan)).toBe(screen.getByRole('button', { name: 'Rest' }))
  })

  it('cycles past the items of a folded group', () => {
    const onSelect = vi.fn()
    render(<Sidebar cycle={{ current: groups[0]?.items[0], onSelect }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Waiting' }))
    keyDown('ArrowDown')
    expect(onSelect).toHaveBeenLastCalledWith(groups[1]?.items[0])
    keyDown('ArrowUp')
    expect(onSelect).toHaveBeenLastCalledWith(groups[1]?.items[1])
  })

  it('moves focus between rows with the arrows, across groups, and to either end', () => {
    render(
      <Sidebar
        renderRow={(i) => (
          <SidebarRow selected={false} menuItems={[]} openMenu={vi.fn()}>
            <button type="button">{i.title}</button>
          </SidebarRow>
        )}
      />,
    )
    const row = (name: string) => screen.getByRole('button', { name })
    row('Item a').focus()
    fireEvent.keyDown(row('Item a'), { key: 'ArrowDown' })
    expect(row('Item b')).toHaveFocus()
    fireEvent.keyDown(row('Item b'), { key: 'ArrowUp' })
    expect(row('Item a')).toHaveFocus()
    fireEvent.keyDown(row('Item a'), { key: 'ArrowUp' })
    expect(row('Item a')).toHaveFocus()
    fireEvent.keyDown(row('Item a'), { key: 'End' })
    expect(row('Item c')).toHaveFocus()
    fireEvent.keyDown(row('Item c'), { key: 'Home' })
    expect(row('Item a')).toHaveFocus()
    // From the row's menu button too, onto the next row's own control.
    fireEvent.keyDown(screen.getAllByRole('button', { name: 'More actions' })[0] as HTMLElement, {
      key: 'ArrowDown',
    })
    expect(row('Item b')).toHaveFocus()
    // Arrows with a modifier are another shortcut's.
    fireEvent.keyDown(row('Item b'), { key: 'ArrowDown', shiftKey: true })
    expect(row('Item b')).toHaveFocus()
  })
})

describe('ConversationSidebar in the app frame', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  function InFrame({
    defaultExpanded = true,
    ...props
  }: Partial<Parameters<typeof ConversationSidebar<Item>>[0]> & { defaultExpanded?: boolean }) {
    const takeover = useAppFrameTakeover(true)
    return (
      <AppFrameTakeover value={takeover.takeover}>
        <AppFrame
          defaultExpanded={defaultExpanded}
          navigation={takeover.navigation}
          footer={<AppFrameToggle />}
        >
          <AppFrameTakeoverContent>
            <Sidebar {...props} />
          </AppFrameTakeoverContent>
        </AppFrame>
      </AppFrameTakeover>
    )
  }

  const list = () => screen.getByRole('region', { name: 'Items' })

  it("is the frame's navigation, with no column, toggle or handle of its own", () => {
    render(<InFrame resize={{ label: 'Resize', hint: '' }} footer={<a href="#p">Providers</a>} />)
    expect(screen.getByRole('complementary')).toContainElement(list())
    expect(list()).toHaveClass('pw-frame-list')
    expect(screen.queryByRole('complementary', { name: 'Items' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
    expect(screen.queryByRole('separator', { name: 'Resize' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Providers' })).toBeInTheDocument()
  })

  it("follows the frame's rail, whatever its own collapsed says", () => {
    render(<InFrame collapsed rail={<li>Rail</li>} />)
    expect(screen.getByText('Item a')).toBeInTheDocument()
    expect(screen.queryByText('Rail')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.getByText('Rail')).toBeInTheDocument()
    expect(screen.queryByText('Item a')).not.toBeInTheDocument()
  })

  it('keeps its top and leaves its footer out in the rail', () => {
    render(
      <InFrame
        defaultExpanded={false}
        top={<button type="button">New</button>}
        footer={<a href="#p">Providers</a>}
      />,
    )
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Providers' })).not.toBeInTheDocument()
  })

  it("marks the open row with the navigation's fill for the current page", () => {
    render(
      <InFrame
        renderRow={(i) => (
          <SidebarRow selected={i.id === 'b'} menuItems={[]} openMenu={() => {}}>
            <a href={`#${i.id}`}>{i.title}</a>
          </SidebarRow>
        )}
      />,
    )
    const open = screen.getByText('Item b').closest('li')
    expect(open).toHaveAttribute('data-selected')
    expect(open).toHaveClass('after:bg-(--pw-frame-active-bg)', 'after:opacity-100')
    const other = screen.getByText('Item a').closest('li')
    expect(other).toHaveClass('before:bg-(--pw-frame-hover)', 'hover:before:opacity-100')
    expect(other).not.toHaveClass('after:opacity-100')
  })
})

describe('SidebarRailItem', () => {
  it('is a link to the item when given an href, and a button otherwise', () => {
    const onSelect = vi.fn()
    render(
      <ul>
        <SidebarRailItem selected label="Deploy" href="/tasks/1" onSelect={onSelect}>
          D
        </SidebarRailItem>
        <SidebarRailItem selected={false} label="Build" onSelect={onSelect}>
          B
        </SidebarRailItem>
      </ul>,
    )
    const link = screen.getByRole('link', { name: 'Deploy' })
    expect(link).toHaveAttribute('href', '/tasks/1')
    expect(link).toHaveAttribute('aria-current', 'page')
    fireEvent.click(screen.getByRole('button', { name: 'Build' }))
    expect(onSelect).toHaveBeenCalledTimes(1)
  })
})
