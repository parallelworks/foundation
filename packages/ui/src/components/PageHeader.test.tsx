// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createContext, type ReactNode, use, useState } from 'react'
import { openTooltip } from '../test/tooltip'
import { overflowingActions } from './headerActionsFit'
import { type Breadcrumb, PageHeader, PageHeaderBar, PageHeaderProvider } from './PageHeader'
import { PageHeaderAction, PageHeaderAddButton, PageHeaderMenu } from './PageHeaderAction'
import { PageHeaderStore } from './pageHeaderStore'

const Icon = ({ className }: { className?: string }) => <svg className={className} />

function Shell({ children, persistent }: { children: ReactNode; persistent?: boolean }) {
  return (
    <PageHeaderProvider>
      <header data-testid="bar">
        <PageHeaderBar persistent={persistent} />
      </header>
      <main data-testid="page">{children}</main>
    </PageHeaderProvider>
  )
}

const bar = () => within(screen.getByTestId('bar'))
const trail: Breadcrumb[] = [
  { label: 'Storage', href: '/storage' },
  { label: 'Buckets', href: '/storage/buckets' },
  { label: 'training-data' },
]

describe('PageHeader in a shell', () => {
  it('renders the trail as an ordered list in a named landmark, the page as its h1', () => {
    render(
      <Shell>
        <PageHeader breadcrumbs={trail} />
      </Shell>,
    )
    const nav = bar().getByRole('navigation', { name: 'Breadcrumb' })
    expect(nav.querySelector('ol')).toBeInTheDocument()
    expect(within(nav).getAllByRole('listitem')).toHaveLength(3)
    expect(within(nav).getByRole('link', { name: 'Buckets' })).toHaveAttribute(
      'href',
      '/storage/buckets',
    )
    const title = screen.getByRole('heading', { level: 1 })
    expect(title).toHaveTextContent('training-data')
    expect(title).toHaveAttribute('aria-current', 'page')
    expect(within(nav).queryByRole('link', { name: 'training-data' })).toBeNull()
    expect(screen.getByTestId('page')).toBeEmptyDOMElement()
  })

  it('leaves the heading to the page’s body when asked, keeping the crumb current', () => {
    render(
      <Shell>
        <PageHeader
          breadcrumbs={trail}
          heading={false}
          actions={<button type="button">Share</button>}
        />
        <h1>Quarterly report</h1>
      </Shell>,
    )
    const nav = bar().getByRole('navigation', { name: 'Breadcrumb' })
    const current = nav.querySelector('[aria-current="page"]')
    expect(current).toHaveTextContent('training-data')
    expect(current?.tagName).toBe('SPAN')
    expect(bar().queryByRole('heading')).toBeNull()
    expect(bar().getByRole('button', { name: 'Share' })).toBeInTheDocument()
    // The page's own is its one h1.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('takes the heading choice from the page whose trail shows', () => {
    render(
      <Shell>
        <PageHeader breadcrumbs={[{ label: 'Storage' }]} />
        <PageHeader breadcrumbs={trail} heading={false} />
      </Shell>,
    )
    expect(bar().queryByRole('heading')).toBeNull()
    expect(screen.getByTestId('bar').querySelector('[aria-current="page"]')).toHaveTextContent(
      'training-data',
    )
  })

  it('leaves the heading out without a shell too', () => {
    const { container } = render(<PageHeader breadcrumbs={trail} heading={false} />)
    expect(screen.queryByRole('heading')).toBeNull()
    expect(container.querySelector('[aria-current="page"]')).toHaveTextContent('training-data')
  })

  it('shows the actions in the bar from the first render, with the page’s context', () => {
    const Scope = createContext('none')
    function Reader() {
      return <span>{use(Scope)}</span>
    }
    render(
      <Shell>
        <Scope value="page context">
          <PageHeader
            breadcrumbs={trail}
            titleActions={<Reader />}
            actions={<button type="button">Save</button>}
          />
        </Scope>
      </Shell>,
    )
    expect(bar().getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(bar().getByText('page context')).toBeInTheDocument()
  })

  it('follows the page as it changes its trail and actions', () => {
    function Page({ name, dirty }: { name: string; dirty: boolean }) {
      return (
        <PageHeader
          breadcrumbs={[{ label: 'Buckets', href: '/b' }, { label: name }]}
          actions={dirty && <button type="button">Save</button>}
        />
      )
    }
    const { rerender } = render(
      <Shell>
        <Page name="" dirty={false} />
      </Shell>,
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Loading')
    rerender(
      <Shell>
        <Page name="training-data" dirty />
      </Shell>,
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('training-data')
    expect(bar().getByRole('button', { name: 'Save' })).toBeInTheDocument()
    rerender(
      <Shell>
        <Page name="training-data" dirty={false} />
      </Shell>,
    )
    expect(bar().queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('leaves nothing behind when the page unmounts or another replaces it', () => {
    function App({ page }: { page: 'list' | 'detail' | 'none' }) {
      if (page === 'none') {
        return null
      }
      return page === 'list' ? (
        <PageHeader
          breadcrumbs={[{ label: 'Buckets' }]}
          actions={<button type="button">New</button>}
        />
      ) : (
        <PageHeader breadcrumbs={trail} actions={<button type="button">Delete</button>} />
      )
    }
    const { rerender } = render(
      <Shell>
        <App page="list" />
      </Shell>,
    )
    rerender(
      <Shell>
        <App page="detail" />
      </Shell>,
    )
    expect(bar().queryByRole('button', { name: 'New' })).toBeNull()
    expect(bar().getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('training-data')
    rerender(
      <Shell>
        <App page="none" />
      </Shell>,
    )
    expect(screen.getByTestId('bar')).toBeEmptyDOMElement()
  })

  it('gives the page’s trail precedence over its layout’s, however the layout updates', () => {
    function Layout({ org, children }: { org: string; children: ReactNode }) {
      return (
        <>
          <PageHeader
            breadcrumbs={[{ label: org, href: '/org' }, { label: 'Members' }]}
            titleActions={<button type="button">Layout menu</button>}
          />
          {children}
        </>
      )
    }
    const page = (
      <PageHeader
        breadcrumbs={[{ label: 'demo', href: '/org' }, { label: 'Add member' }]}
        actions={<button type="button">Save</button>}
      />
    )
    const { rerender } = render(
      <Shell>
        <Layout org="demo">{page}</Layout>
      </Shell>,
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Add member')
    rerender(
      <Shell>
        <Layout org="Demo Organization">{page}</Layout>
      </Shell>,
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Add member')
    const buttons = bar().getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['Layout menu', 'Save'])
  })

  it('falls back to the layout’s trail on a page that names none', () => {
    render(
      <Shell>
        <PageHeader breadcrumbs={[{ label: 'demo', href: '/org' }, { label: 'Members' }]} />
        <PageHeader actions={<button type="button">Invite</button>} />
      </Shell>,
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Members')
    expect(bar().getByRole('button', { name: 'Invite' })).toBeInTheDocument()
  })

  it('hides the bar while a page asks, even a persistent one', () => {
    const { rerender } = render(
      <Shell persistent>
        <PageHeader breadcrumbs={trail} hidden />
      </Shell>,
    )
    expect(screen.getByTestId('bar')).toBeEmptyDOMElement()
    rerender(
      <Shell persistent>
        <PageHeader breadcrumbs={trail} />
      </Shell>,
    )
    expect(bar().getByRole('heading', { level: 1 })).toBeInTheDocument()
  })

  it('keeps a persistent bar when the page declares nothing', () => {
    const { rerender } = render(<Shell persistent>{null}</Shell>)
    expect(screen.getByTestId('bar')).not.toBeEmptyDOMElement()
    rerender(<Shell>{null}</Shell>)
    expect(screen.getByTestId('bar')).toBeEmptyDOMElement()
  })

  it('keeps an action’s state when the bar hides and returns', () => {
    function Counter() {
      const [n, setN] = useState(0)
      return (
        <button type="button" onClick={() => setN(n + 1)}>
          Clicked {n}
        </button>
      )
    }
    function Page({ hidden }: { hidden: boolean }) {
      return <PageHeader breadcrumbs={trail} hidden={hidden} actions={<Counter />} />
    }
    const { rerender } = render(
      <Shell>
        <Page hidden={false} />
      </Shell>,
    )
    fireEvent.click(bar().getByRole('button', { name: 'Clicked 0' }))
    rerender(
      <Shell>
        <Page hidden />
      </Shell>,
    )
    rerender(
      <Shell>
        <Page hidden={false} />
      </Shell>,
    )
    expect(bar().getByRole('button', { name: 'Clicked 1' })).toBeInTheDocument()
  })

  it('needs a provider for the bar', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<PageHeaderBar />)).toThrow(/PageHeaderProvider/)
    quiet.mockRestore()
  })
})

describe('a trail too wide for its bar', () => {
  afterEach(() => vi.restoreAllMocks())

  it('folds all but the parent into a menu of links', () => {
    // jsdom lays nothing out: make the trail's natural width exceed the row.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    render(
      <Shell>
        <PageHeader
          breadcrumbs={[
            { label: 'Organizations', href: '/org' },
            { label: 'Research', href: '/org/research' },
            { label: 'Cloud accounts', href: '/org/research/cloud' },
            { label: 'production' },
          ]}
        />
      </Shell>,
    )
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(nav).queryByRole('link', { name: 'Organizations' })).toBeNull()
    expect(within(nav).getByRole('link', { name: 'Cloud accounts' })).toBeInTheDocument()
    fireEvent.click(within(nav).getByRole('button', { name: 'Show full path' }))
    expect(screen.getByRole('menuitem', { name: 'Research' }).closest('a')).toHaveAttribute(
      'href',
      '/org/research',
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('production')
  })

  it('shows every crumb while it fits', () => {
    render(
      <Shell>
        <PageHeader breadcrumbs={trail} />
      </Shell>,
    )
    expect(screen.queryByRole('button', { name: 'Show full path' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Storage' })).toBeInTheDocument()
  })
})

describe('PageHeader without a provider', () => {
  it('renders its own bar in place', () => {
    render(<PageHeader breadcrumbs={trail} actions={<button type="button">Save</button>} />)
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('shows the surface it sits on, where the shell bar paints its own', () => {
    const outer = (el: HTMLElement) => el.closest('.\\@container') as HTMLElement
    const { unmount } = render(<PageHeader breadcrumbs={trail} />)
    const inPlace = outer(screen.getByRole('navigation', { name: 'Breadcrumb' }))
    expect(inPlace.className).not.toMatch(/\bbg-/)
    unmount()
    render(
      <Shell>
        <PageHeader breadcrumbs={trail} />
      </Shell>,
    )
    const shellBar = outer(bar().getByRole('navigation', { name: 'Breadcrumb' }))
    expect(shellBar).toHaveClass('bg-(--theme-app-bg)')
  })
})

describe('PageHeaderStore', () => {
  const fills = { titleActions: false, actions: false, toolbar: false }

  it('publishes only when a declaration changes', () => {
    const store = new PageHeaderStore()
    const listener = vi.fn()
    store.subscribe(listener)
    store.set(1, {
      breadcrumbs: [{ label: 'A' }],
      heading: true,
      hidden: false,
      nodes: null,
      fills,
    })
    const first = store.getSnapshot()
    // An equal trail in a new array, as an inline prop makes each render.
    store.set(1, {
      breadcrumbs: [{ label: 'A' }],
      heading: true,
      hidden: false,
      nodes: null,
      fills,
    })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot()).toBe(first)
    store.set(1, {
      breadcrumbs: [{ label: 'B' }],
      heading: true,
      hidden: false,
      nodes: null,
      fills,
    })
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe('PageHeaderAction', () => {
  it('names the control from ariaLabel while keeping the visible label', () => {
    render(<PageHeaderAction icon={Icon} label="Save" ariaLabel="Save flags" onClick={() => {}} />)
    expect(screen.getByRole('button', { name: 'Save flags' })).toHaveTextContent('Save')
  })

  it('links in the app, or out of it in a new tab', () => {
    render(
      <>
        <PageHeaderAction icon={Icon} label="Edit" href="/edit" />
        <PageHeaderAction icon={Icon} label="Open" href="https://example.com" external />
      </>,
    )
    expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', '/edit')
    const out = screen.getByRole('link', { name: /^Open/ })
    expect(out).toHaveAttribute('target', '_blank')
    expect(out).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('is a small outline button by default, link-colored text when asked, and never red in the bar', () => {
    render(
      <>
        <PageHeaderAction icon={Icon} label="Add" onClick={() => {}} />
        <PageHeaderAction icon={Icon} label="Open" href="/somewhere" variant="link" />
        <PageHeaderAction icon={Icon} label="Remove" destructive onClick={() => {}} />
        <PageHeaderAction icon={Icon} label="Edit" iconOnly onClick={() => {}} />
      </>,
    )
    expect(screen.getByRole('button', { name: 'Add' })).toHaveClass('border', 'min-h-6')
    const open = screen.getByRole('link', { name: 'Open' })
    expect(open).toHaveClass('*:text-(--theme-link)')
    expect(open).not.toHaveClass('border')
    // Destructive reads in the error color only as a menu entry; in the bar it is like the others.
    const remove = screen.getByRole('button', { name: 'Remove' })
    expect(remove).toHaveClass('border')
    expect(remove.className).not.toContain('theme-error')
    // An icon beside the title stays bare.
    expect(screen.getByRole('button', { name: 'Edit' })).not.toHaveClass('border')
  })

  it('stays focusable when disabled, says why and swallows presses', async () => {
    const onClick = vi.fn()
    render(
      <PageHeaderAction
        icon={Icon}
        label="Save"
        onClick={onClick}
        disabled
        disabledReason="Nothing to save yet"
      />,
    )
    const button = screen.getByRole('button', { name: 'Save. Nothing to save yet' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).not.toBeDisabled()
    act(() => button.focus())
    await waitFor(() => expect(openTooltip()).toHaveTextContent('Nothing to save yet'))
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('keeps a disabled link a link that goes nowhere', () => {
    render(
      <PageHeaderAction
        icon={Icon}
        label="Edit"
        href="/edit"
        disabled
        disabledReason="Read only"
      />,
    )
    const link = screen.getByRole('link', { name: 'Edit. Read only' })
    expect(link).toHaveAttribute('aria-disabled', 'true')
    expect(link).not.toHaveAttribute('href')
  })

  it('reports a toggle’s state', () => {
    render(<PageHeaderAction icon={Icon} iconOnly label="Favorite" pressed onClick={() => {}} />)
    expect(screen.getByRole('button', { name: 'Favorite' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('PageHeaderAddButton', () => {
  it('keeps a disabled menu item inert and names its reason', () => {
    const onSelect = vi.fn()
    render(
      <PageHeaderAddButton
        label="Create key"
        word="create"
        menu={[
          { label: 'API key', onClick: vi.fn() },
          {
            label: 'Service key',
            onClick: onSelect,
            disabled: true,
            disabledReason: 'No allocations available',
          },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Create key' }))
    const item = screen.getByRole('menuitem', { name: 'Service key. No allocations available' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(item)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('shows the verb and is named by the full action', () => {
    render(<PageHeaderAddButton label="New cluster" word="create" href="/new" />)
    expect(screen.getByRole('link', { name: 'New cluster' })).toHaveTextContent('Create')
  })
})

describe('PageHeaderMenu', () => {
  it('renders nothing without items', () => {
    const { container } = render(<PageHeaderMenu items={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('is named Actions unless told otherwise', () => {
    render(<PageHeaderMenu items={[{ label: 'Delete', onClick: () => {} }]} />)
    expect(screen.getByRole('button', { name: 'Actions' })).toBeInTheDocument()
  })
})

describe('a busy header action', () => {
  it('shows a spinner, keeps focus and can’t be pressed again', () => {
    const onClick = vi.fn()
    render(<PageHeaderAction icon={Icon} label="Run" onClick={onClick} loading />)
    const run = screen.getByRole('button', { name: 'Run' })
    expect(run).toHaveAttribute('aria-busy', 'true')
    expect(run).toHaveAttribute('aria-disabled', 'true')
    expect(run).not.toBeDisabled()
    fireEvent.click(run)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('works the same for the add button', () => {
    const onClick = vi.fn()
    render(<PageHeaderAddButton label="New cluster" onClick={onClick} loading />)
    fireEvent.click(screen.getByRole('button', { name: 'New cluster' }))
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('actions too wide for their bar', () => {
  afterEach(() => vi.restoreAllMocks())

  // A 360px bar, a trail kept at 160px, and actions 100px each with 4px gaps:
  // one fits beside the "…" button.
  function layOut() {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('min-h-12') ? 360 : 0
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const el = this as HTMLElement
      let width = 0
      if (el.parentElement?.dataset['headerAction'] !== undefined) {
        width = 100
      } else if (el.querySelector('[data-header-action]')) {
        const shown = [...el.querySelectorAll('[data-header-action]')].filter(
          (item) => !item.hasAttribute('hidden'),
        ).length
        const menu = el.querySelector('[aria-label="More actions"]') ? 1 : 0
        width = shown * 100 + menu * 24 + Math.max(0, shown + menu - 1) * 4
      }
      return { width, height: 24, top: 0, left: 0, right: width, bottom: 24 } as DOMRect
    })
  }

  it('moves the trailing ones into a menu that runs them', async () => {
    layOut()
    const archive = vi.fn()
    render(
      <Shell>
        <PageHeader
          breadcrumbs={trail}
          actions={
            <>
              <PageHeaderAction icon={Icon} label="Run" onClick={() => {}} />
              <PageHeaderAction icon={Icon} label="Duplicate" href="/duplicate" />
              <PageHeaderAction icon={Icon} label="Archive" onClick={archive} />
            </>
          }
        />
      </Shell>,
    )
    const more = await waitFor(() => bar().getByRole('button', { name: 'More actions' }))
    expect(bar().getByRole('button', { name: 'Run' })).toBeVisible()
    expect(bar().queryByRole('button', { name: 'Archive' })).toBeNull()
    fireEvent.click(more)
    expect(screen.getByRole('menuitem', { name: 'Duplicate' }).closest('a')).toHaveAttribute(
      'href',
      '/duplicate',
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    expect(archive).toHaveBeenCalledOnce()
  })

  it('keeps the primary action in the bar and moves the others', async () => {
    layOut()
    const save = vi.fn()
    render(
      <Shell>
        <PageHeader
          breadcrumbs={trail}
          actions={
            <>
              <PageHeaderAction icon={Icon} label="Discard" onClick={() => {}} />
              <PageHeaderAction icon={Icon} label="Refresh" onClick={() => {}} />
              <PageHeaderAction icon={Icon} label="Save" primary onClick={save} />
            </>
          }
        />
      </Shell>,
    )
    const more = await waitFor(() => bar().getByRole('button', { name: 'More actions' }))
    expect(bar().queryByRole('button', { name: 'Discard' })).toBeNull()
    expect(bar().queryByRole('button', { name: 'Refresh' })).toBeNull()
    fireEvent.click(bar().getByRole('button', { name: 'Save' }))
    expect(save).toHaveBeenCalledOnce()
    fireEvent.click(more)
    expect(screen.getByRole('menuitem', { name: 'Discard' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Save' })).toBeNull()
  })

  it('keeps every action while they fit', () => {
    render(
      <Shell>
        <PageHeader
          breadcrumbs={trail}
          actions={<PageHeaderAction icon={Icon} label="Run" onClick={() => {}} />}
        />
      </Shell>,
    )
    expect(bar().queryByRole('button', { name: 'More actions' })).toBeNull()
  })
})

describe('overflowingActions', () => {
  const items = ['a', 'b', 'c'].map((id) => ({ id, width: 100 }))

  it('moves nothing while all fit', () => {
    expect(overflowingActions(items, 308, [], 308)).toEqual([])
  })

  it('moves the last ones first, making room for the menu button', () => {
    expect(overflowingActions(items, 308, [], 184)).toEqual(['b', 'c'])
  })

  it('never moves a primary action, moving the ones before it instead', () => {
    const withPrimary = items.map((item) => ({ ...item, primary: item.id === 'c' }))
    expect(overflowingActions(withPrimary, 308, [], 184)).toEqual(['a', 'b'])
    expect(overflowingActions(withPrimary, 128, ['a', 'b'], 184)).toEqual(['a', 'b'])
  })

  it('gives the same answer once they have moved', () => {
    expect(overflowingActions(items, 128, ['b', 'c'], 184)).toEqual(['b', 'c'])
    expect(overflowingActions(items, 128, ['b', 'c'], 400)).toEqual([])
  })
})
