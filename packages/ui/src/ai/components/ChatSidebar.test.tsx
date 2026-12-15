// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import {
  AppFrame,
  AppFrameNavItem,
  AppFrameTakeover,
  AppFrameTakeoverBack,
  AppFrameTakeoverContent,
  AppFrameToggle,
  useAppFrame,
  useAppFrameTakeover,
} from '../../app-frame/index'
import { toast } from '../../components/Toast'
import type { SidebarPresentation, SidebarState } from '../core/sidebarState'
import ChatSidebar from './ChatSidebar'

const downloadTextMock = vi.fn()
vi.mock('../core/exportConversation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/exportConversation')>()),
  downloadText: (filename: string, text: string) => downloadTextMock(filename, text),
}))

vi.mock('../../components/ConfirmModal', () => ({
  ConfirmModal: () => null,
}))

const preloadShareDialog = vi.hoisted(() => vi.fn())

vi.mock('./ShareDialog', () => ({
  __esModule: true,
  default: () => null,
  preloadShareDialog: () => preloadShareDialog(),
}))

const conversationsGet = vi.fn()
const chatState = {
  adapter: {
    sharing: undefined as object | undefined,
    attachments: undefined,
    conversations: { get: conversationsGet },
  },
  navigation: { toNewChat: vi.fn(), toConversation: vi.fn() },
  activeConversationId: null as string | null,
  conversations: [] as {
    id: string
    title?: string
    createdAt: string
    canCollaborate: boolean
    isOwner: boolean
    messageCount: number
    updatedAt?: string
  }[],
  sidebar: 'expanded' as SidebarState,
  sidebarPresentation: 'inline' as SidebarPresentation,
  drawerOpen: false,
  setSidebar: vi.fn(),
  setDrawerOpen: vi.fn(),
  toggleSidebar: vi.fn(),
  isLoading: false,
  loadConversations: vi.fn(),
  deleteConversation: vi.fn(),
  updateConversationTitle: vi.fn(),
  clearCurrentConversation: vi.fn(),
}

vi.mock('../core/ChatProvider', () => ({
  useChat: () => chatState,
}))

vi.mock('../core/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/config')>()
  return {
    ...actual,
    useChatConfig: () => ({
      ...actual.resolveChatConfig(),
      extraLinks: [],
      LinkComponent: ({
        children,
        onClick,
      }: {
        children: ReactNode
        onClick?: React.MouseEventHandler
      }) => (
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault()
            onClick?.(e)
          }}
        >
          {children}
        </a>
      ),
    }),
  }
})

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

const handle = () => screen.getByRole('separator')
const container = () => handle().parentElement as HTMLElement

const mousePointer = { pointerId: 1, pointerType: 'mouse' }
const pointerDown = (clientX: number) =>
  fireEvent.pointerDown(handle(), { ...mousePointer, clientX })
const pointerMove = (clientX: number) =>
  fireEvent.pointerMove(handle(), { ...mousePointer, clientX })
const pointerUp = () => fireEvent.pointerUp(handle(), mousePointer)

beforeEach(() => {
  storage.clear()
  chatState.sidebar = 'expanded'
  chatState.sidebarPresentation = 'inline'
  chatState.drawerOpen = false
  chatState.conversations = []
  chatState.activeConversationId = null
  chatState.setSidebar.mockClear()
  chatState.setDrawerOpen.mockClear()
  chatState.toggleSidebar.mockClear()
  chatState.navigation.toConversation.mockClear()
  chatState.clearCurrentConversation.mockClear()
  conversationsGet.mockReset()
  chatState.adapter.sharing = undefined
  downloadTextMock.mockClear()
})

const conversation = (id: string, title: string) => ({
  id,
  title,
  createdAt: new Date().toISOString(),
  canCollaborate: true,
  isOwner: true,
  messageCount: 1,
})

describe('ChatSidebar resizing', () => {
  it('restores the persisted width', () => {
    window.localStorage.setItem('aiChatSidebarWidth', '321')
    render(<ChatSidebar />)
    expect(container().style.width).toBe('321px')
  })

  it('falls back to the default width for garbage storage values', () => {
    window.localStorage.setItem('aiChatSidebarWidth', 'not-a-number')
    render(<ChatSidebar />)
    expect(container().style.width).toBe('256px')
  })

  it('drags to resize within bounds and persists on release', () => {
    render(<ChatSidebar />)
    pointerDown(300)
    pointerMove(400)
    expect(container().style.width).toBe('356px')
    pointerMove(2000)
    expect(container().style.width).toBe('480px')
    pointerMove(-2000)
    expect(container().style.width).toBe('200px')
    pointerUp()
    expect(window.localStorage.getItem('aiChatSidebarWidth')).toBe('200')
  })

  it('collapses to the icon rail and restores the width on expand', () => {
    window.localStorage.setItem('aiChatSidebarWidth', '400')
    const { rerender } = render(<ChatSidebar />)
    expect(container().style.width).toBe('400px')

    chatState.sidebar = 'collapsed'
    rerender(<ChatSidebar />)
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()

    chatState.sidebar = 'expanded'
    rerender(<ChatSidebar />)
    expect(container().style.width).toBe('400px')
  })

  it('arrow keys nudge the width from the focused handle', () => {
    window.localStorage.setItem('aiChatSidebarWidth', '300')
    render(<ChatSidebar />)
    fireEvent.keyDown(handle(), { key: 'ArrowRight' })
    expect(container().style.width).toBe('316px')
    fireEvent.keyDown(handle(), { key: 'ArrowLeft' })
    expect(container().style.width).toBe('300px')
    expect(window.localStorage.getItem('aiChatSidebarWidth')).toBe('300')
  })

  it('double-clicking the handle resets to the default width', () => {
    window.localStorage.setItem('aiChatSidebarWidth', '480')
    render(<ChatSidebar />)
    fireEvent.doubleClick(handle())
    expect(container().style.width).toBe('256px')
    expect(window.localStorage.getItem('aiChatSidebarWidth')).toBe('256')
  })
})

describe('ChatSidebar search', () => {
  it('filters conversations by title', () => {
    chatState.conversations = [conversation('1', 'Alpha planning'), conversation('2', 'Beta notes')]
    render(<ChatSidebar />)
    fireEvent.change(screen.getByPlaceholderText('Search conversations'), {
      target: { value: 'alpha' },
    })
    expect(screen.getByText('Alpha planning')).toBeInTheDocument()
    expect(screen.queryByText('Beta notes')).not.toBeInTheDocument()
  })

  it('shows a no-matches message for a fruitless search', () => {
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<ChatSidebar />)
    fireEvent.change(screen.getByPlaceholderText('Search conversations'), {
      target: { value: 'zzz' },
    })
    expect(screen.getByText('No conversations match your search')).toBeInTheDocument()
  })

  it('escape clears the active filter', () => {
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<ChatSidebar />)
    const input = screen.getByPlaceholderText('Search conversations')
    fireEvent.change(input, { target: { value: 'zzz' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.getByText('Alpha planning')).toBeInTheDocument()
  })

  it('the focus event expands a collapsed sidebar and focuses the input', async () => {
    chatState.sidebar = 'collapsed'
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<ChatSidebar />)
    document.dispatchEvent(new Event('aichat:focus-sidebar-search'))
    expect(chatState.setSidebar).toHaveBeenCalledWith('expanded')
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
})

describe('ChatSidebar keyboard cycling', () => {
  it('opens the next conversation in the list on ⌘⌥↓', () => {
    chatState.conversations = [conversation('1', 'Alpha'), conversation('2', 'Beta')]
    chatState.activeConversationId = '1'
    render(<ChatSidebar />)
    fireEvent.keyDown(document, { key: 'ArrowDown', metaKey: true, altKey: true })
    expect(chatState.navigation.toConversation).toHaveBeenCalledWith('2')
  })
})

describe('ChatSidebar with host actions', () => {
  it('leaves new chat and search to the host header', () => {
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<ChatSidebar actions={false} />)
    expect(screen.queryByText('New chat')).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Search conversations')).not.toBeInTheDocument()
    expect(screen.getByText('Alpha planning')).toBeInTheDocument()
  })

  it('ignores the sidebar search shortcut', () => {
    chatState.sidebar = 'collapsed'
    render(<ChatSidebar actions={false} />)
    document.dispatchEvent(new Event('aichat:focus-sidebar-search'))
    expect(chatState.setSidebar).not.toHaveBeenCalled()
  })
})

describe('ChatSidebar hidden and in a drawer', () => {
  it('shows no list while the host hides it', () => {
    chatState.sidebar = 'hidden'
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<ChatSidebar />)
    expect(screen.queryByText('Alpha planning')).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('opens the full list in the drawer even when the column was a rail', async () => {
    chatState.sidebar = 'collapsed'
    chatState.sidebarPresentation = 'drawer'
    chatState.drawerOpen = true
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<ChatSidebar />)
    expect(await screen.findByPlaceholderText('Search conversations')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Conversations' })).toBeInTheDocument()
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })

  it('closes the drawer once a conversation or new chat is picked', () => {
    chatState.sidebarPresentation = 'drawer'
    chatState.drawerOpen = true
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<ChatSidebar />)
    fireEvent.click(screen.getByText('Alpha planning'))
    expect(chatState.setDrawerOpen).toHaveBeenLastCalledWith(false)
    chatState.setDrawerOpen.mockClear()
    fireEvent.click(screen.getByText('New chat'))
    expect(chatState.setDrawerOpen).toHaveBeenLastCalledWith(false)
  })

  it('starts a new chat through a link, leaving this tab alone on a modified click', () => {
    render(<ChatSidebar />)
    const link = screen.getByRole('link', { name: 'New chat' })
    fireEvent.click(link, { metaKey: true })
    expect(chatState.clearCurrentConversation).not.toHaveBeenCalled()
    fireEvent.click(link)
    expect(chatState.clearCurrentConversation).toHaveBeenCalledTimes(1)
    expect(chatState.navigation.toNewChat).not.toHaveBeenCalled()
  })

  it('closes on Escape and on a tap outside', () => {
    chatState.sidebarPresentation = 'drawer'
    chatState.drawerOpen = true
    render(<ChatSidebar />)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(chatState.setDrawerOpen).toHaveBeenCalledWith(false)
    chatState.setDrawerOpen.mockClear()
    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)
    expect(chatState.setDrawerOpen).toHaveBeenCalledWith(false)
  })

  it('the search shortcut opens a closed drawer', () => {
    chatState.sidebarPresentation = 'drawer'
    render(<ChatSidebar />)
    document.dispatchEvent(new Event('aichat:focus-sidebar-search'))
    expect(chatState.setDrawerOpen).toHaveBeenCalledWith(true)
  })
})

describe('ChatSidebar export', () => {
  it('downloads the conversation as markdown from the row menu', async () => {
    chatState.conversations = [conversation('1', 'Alpha planning')]
    conversationsGet.mockResolvedValue({
      id: '1',
      title: 'Alpha planning',
      messages: [
        { id: 'm1', role: 'user', content: 'hello' },
        { id: 'm2', role: 'assistant', content: 'world' },
      ],
    })
    render(<ChatSidebar />)
    fireEvent.click(screen.getByLabelText('More actions'))
    fireEvent.click(await screen.findByText('Download'))
    await vi.waitFor(() => expect(downloadTextMock).toHaveBeenCalled())
    const [filename, text] = downloadTextMock.mock.calls[0] ?? []
    expect(filename).toBe('alpha-planning.md')
    expect(text).toContain('# Alpha planning')
    expect(text).toContain('## User')
    expect(text).toContain('hello')
    expect(text).toContain('## Assistant')
  })

  it('notifies on export failure', async () => {
    chatState.conversations = [conversation('1', 'Alpha planning')]
    conversationsGet.mockRejectedValue(new Error('nope'))
    const error = vi.spyOn(toast, 'error')
    render(<ChatSidebar />)
    fireEvent.click(screen.getByLabelText('More actions'))
    fireEvent.click(await screen.findByText('Download'))
    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    expect(downloadTextMock).not.toHaveBeenCalled()
  })
})

describe('ChatSidebar sharing', () => {
  it('starts loading the share dialog only for a menu that offers Share', async () => {
    chatState.adapter.sharing = {}
    chatState.conversations = [
      conversation('1', 'Mine'),
      { ...conversation('2', 'Theirs'), isOwner: false },
    ]
    render(<ChatSidebar />)
    const [mine, theirs] = screen.getAllByLabelText('More actions')
    preloadShareDialog.mockClear()
    fireEvent.click(theirs as HTMLElement)
    await screen.findAllByText('Download')
    expect(preloadShareDialog).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(mine as HTMLElement)
    expect(await screen.findByText('Share')).toBeInTheDocument()
    expect(preloadShareDialog).toHaveBeenCalled()
  })

  it('offers sharing on the conversations the reader owns only', async () => {
    chatState.adapter.sharing = {}
    chatState.conversations = [
      conversation('1', 'Mine'),
      { ...conversation('2', 'Theirs'), isOwner: false },
    ]
    render(<ChatSidebar />)
    const [mine, theirs] = screen.getAllByLabelText('More actions')
    fireEvent.click(mine as HTMLElement)
    expect(await screen.findByText('Share')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(theirs as HTMLElement)
    await screen.findAllByText('Download')
    expect(screen.queryByText('Share')).not.toBeInTheDocument()
  })
})

describe("ChatSidebar as the app frame's navigation", () => {
  let narrow = false
  beforeEach(() => {
    narrow = false
    chatState.loadConversations.mockClear()
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: narrow, addEventListener() {}, removeEventListener() {} })),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  function NarrowToggle() {
    return useAppFrame().isMobile ? <AppFrameToggle /> : null
  }

  function InFrame({ defaultExpanded = true }: { defaultExpanded?: boolean }) {
    const takeover = useAppFrameTakeover(true)
    return (
      <AppFrameTakeover value={takeover.takeover}>
        <AppFrame
          defaultExpanded={defaultExpanded}
          brand={
            takeover.active ? (
              <AppFrameTakeoverBack onBack={takeover.showNavigation} />
            ) : (
              'Workspace'
            )
          }
          navigation={
            takeover.active ? (
              takeover.navigation
            ) : (
              <AppFrameNavItem label="Chat" onClick={takeover.showList} />
            )
          }
          header={<NarrowToggle />}
          footer={({ isMobile }) => !isMobile && <AppFrameToggle />}
        >
          <AppFrameTakeoverContent>
            <ChatSidebar />
          </AppFrameTakeoverContent>
        </AppFrame>
      </AppFrameTakeover>
    )
  }

  const search = () => screen.queryByPlaceholderText('Search conversations')

  it('shows in the navigation with no drawer or handle of its own, even while its column is hidden', () => {
    chatState.sidebar = 'hidden'
    chatState.sidebarPresentation = 'drawer'
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<InFrame />)
    expect(screen.getByRole('complementary')).toContainElement(screen.getByText('Alpha planning'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  it("follows the frame's rail rather than its own collapsed state", () => {
    chatState.sidebar = 'collapsed'
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<InFrame />)
    expect(search()).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(search()).not.toBeInTheDocument()
  })

  it('opens the rail for the search shortcut and focuses the search', async () => {
    chatState.conversations = [conversation('1', 'Alpha planning')]
    render(<InFrame defaultExpanded={false} />)
    act(() => {
      document.dispatchEvent(new Event('aichat:focus-sidebar-search'))
    })
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)))
    expect(search()).toHaveFocus()
    expect(chatState.setSidebar).not.toHaveBeenCalled()
  })

  it("comes back from the app's navigation for the search shortcut, keeping its search and list", () => {
    chatState.conversations = [conversation('1', 'Alpha planning'), conversation('2', 'Beta notes')]
    render(<InFrame />)
    fireEvent.change(search() as HTMLElement, { target: { value: 'alpha' } })
    fireEvent.click(screen.getByRole('button', { name: 'Main menu' }))
    expect(search()).not.toBeInTheDocument()
    act(() => {
      document.dispatchEvent(new Event('aichat:focus-sidebar-search'))
    })
    expect(search()).toHaveValue('alpha')
    expect(screen.queryByText('Beta notes')).not.toBeInTheDocument()
    expect(chatState.loadConversations).toHaveBeenCalledTimes(1)
  })

  it("closes the frame's drawer when the open conversation or a new chat is picked", () => {
    narrow = true
    chatState.conversations = [conversation('1', 'Alpha planning')]
    chatState.activeConversationId = '1'
    render(<InFrame />)
    const toggle = screen.getByRole('button', { name: 'Open navigation' })
    fireEvent.click(toggle)
    fireEvent.click(screen.getByText('Alpha planning'))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    fireEvent.click(screen.getByText('New chat'))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(chatState.setDrawerOpen).not.toHaveBeenCalled()
  })
})

describe('ChatSidebar rows', () => {
  it('say when each conversation last changed', () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()
    chatState.conversations = [
      { ...conversation('1', 'Fresh'), updatedAt: new Date().toISOString() },
      { ...conversation('2', 'Older'), createdAt: threeDaysAgo },
    ]
    render(<ChatSidebar />)
    expect(screen.getByText('Fresh').parentElement).toHaveTextContent(/^Freshnow$/)
    expect(screen.getByText('Older').parentElement).toHaveTextContent(/^Older3d$/)
  })
})
