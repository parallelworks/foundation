// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ChatMessage as Message } from '../types'
import ChatMessage from './ChatMessage'

// Mock the icons
// Parts messages delegate to the agent renderer; its internals are covered
// by its own suite.
vi.mock('./agent/AgentMessageParts', () => ({
  __esModule: true,
  default: ({ message, onApprovalAnswer }: { message: Message; onApprovalAnswer?: unknown }) => (
    <div
      data-testid="agent-parts-mock"
      data-answerable={String(!!onApprovalAnswer)}
      data-waiting-on={message.parts?.find((p) => p.kind === 'approval')?.waitingOn ?? ''}
    />
  ),
}))

// Mock the Markdown component
vi.mock('../ui/Markdown', () => ({
  __esModule: true,
  default: ({ children, compact }: { children: string; compact?: boolean }) => (
    <div data-testid="markdown" data-compact={compact}>
      {children}
    </div>
  ),
}))

// Mock BranchNavigator
vi.mock('./BranchNavigator', () => ({
  __esModule: true,
  default: () => <div data-testid="branch-navigator">Branch Nav</div>,
}))

// Mock Avatar
vi.mock('../../components/Avatar', () => ({
  Avatar: ({ name, tooltip }: { name?: string; tooltip?: boolean }) => (
    <div data-testid="avatar" data-tooltip={String(!!tooltip)}>
      {name}
    </div>
  ),
}))

// ==========================================
// Test Helpers
// ==========================================

const createMockMessage = (overrides: Partial<Message> = {}): Message => ({
  id: `msg-${Math.random().toString(36).substring(7)}`,
  role: 'user',
  content: 'Test message content',
  ...overrides,
})

const defaultProps = {
  message: createMockMessage(),
  allMessages: [] as Message[],
  attachmentDownloadUrl: (id: string) => `/api/aichat/attachments/${id}/download`,
}

// ==========================================
// Tests
// ==========================================

describe('ChatMessage', () => {
  describe('rendering', () => {
    it('renders user message content', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Hello, world!',
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.getByText('Hello, world!')).toBeInTheDocument()
    })

    it('links the URLs in a user message, around and between its pastes', () => {
      const paste = { id: 1, placeholder: '[Pasted text #1]', lines: 40, bytes: 4000 }
      const message = createMockMessage({
        role: 'user',
        content: `Match https://example.com/a.\n\n${paste.placeholder}\n\nand (http://example.org/b)`,
        pastes: [paste],
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      const links = screen.getAllByRole('link')
      expect(links.map((a) => a.getAttribute('href'))).toEqual([
        'https://example.com/a',
        'http://example.org/b',
      ])
      expect(links[0]).toHaveAttribute('target', '_blank')
      expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer')
      expect(screen.getByTestId('paste-file-card')).toBeInTheDocument()
    })

    it('renders assistant message with Markdown', () => {
      const message = createMockMessage({
        role: 'assistant',
        content: '**Bold text**',
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.getByTestId('markdown')).toBeInTheDocument()
      expect(screen.getByTestId('markdown')).toHaveTextContent('**Bold text**')
    })

    it('renders the agent parts timeline when parts are present', () => {
      const message = createMockMessage({
        role: 'assistant',
        content: '',
        parts: [{ kind: 'text', text: 'hi' }],
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.getByTestId('agent-parts-mock')).toBeInTheDocument()
    })

    it('does not render tool messages', () => {
      const message = createMockMessage({
        role: 'tool',
        content: 'Tool result',
      })

      const { container } = render(<ChatMessage {...defaultProps} message={message} />)

      expect(container.firstChild).toBeNull()
    })

    it('does not render assistant messages with only tool calls', () => {
      const message = createMockMessage({
        role: 'assistant',
        content: '',
        toolCalls: [
          {
            id: 'call-1',
            type: 'function',
            function: { name: 'test', arguments: '{}' },
          },
        ],
      })

      const { container } = render(<ChatMessage {...defaultProps} message={message} />)

      expect(container.firstChild).toBeNull()
    })
  })

  describe('command answers', () => {
    it('hangs what a command answered under the person’s message, not as a reply', () => {
      render(
        <ChatMessage
          {...defaultProps}
          message={createMockMessage({
            content: '/goal the retry suite passes',
            commandAnswer: { text: 'Goal set: the retry suite passes' },
          })}
        />,
      )
      // The hook it hangs from is drawn, not a character a reader would hear or copy.
      expect(screen.getByTestId('command-answer')).toHaveTextContent(
        /^Goal set: the retry suite passes$/,
      )
      expect(screen.getByTestId('command-answer-hook')).toHaveAttribute('aria-hidden', 'true')
      expect(screen.queryByTestId('command-document')).toBeNull()
    })

    it('boxes a document the command showed, such as a plan', () => {
      render(
        <ChatMessage
          {...defaultProps}
          message={createMockMessage({
            content: '/plan',
            commandAnswer: { text: 'plans/retry.md', document: '## Plan\n\n1. Ship it' },
          })}
        />,
      )
      expect(screen.getByTestId('command-answer')).toHaveTextContent('plans/retry.md')
      // A long path wraps after a separator, never mid-name.
      expect(screen.getByTestId('command-answer').querySelectorAll('wbr')).toHaveLength(1)
      expect(screen.getByTestId('command-document')).toHaveTextContent('1. Ship it')
      expect(screen.getByTestId('markdown')).not.toHaveAttribute('data-compact')
    })

    it('keeps a command the answer names whole, never breaking after its slash', () => {
      render(
        <ChatMessage
          {...defaultProps}
          message={createMockMessage({
            content: '/review',
            commandAnswer: { text: 'Its tools stay off until you run /skills trust review' },
          })}
        />,
      )
      expect(screen.getByTestId('command-answer').querySelectorAll('wbr')).toHaveLength(0)
    })

    it('opens to more behind the line on request, at the line’s size', () => {
      render(
        <ChatMessage
          {...defaultProps}
          message={createMockMessage({
            content: '/compact',
            commandAnswer: { text: 'Compacted', detail: 'Summary of the conversation.' },
          })}
        />,
      )
      expect(screen.queryByText('Summary of the conversation.')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /Compacted/ }))
      expect(screen.getByTestId('markdown')).toHaveTextContent('Summary of the conversation.')
      expect(screen.getByTestId('markdown')).toHaveAttribute('data-compact')
    })
  })

  describe('error display', () => {
    it('displays error message when message has error', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Failed message',
        error: 'Failed to send message',
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.getByText('Failed to send message')).toBeInTheDocument()
    })

    it('displays the error of a reply made only of parts, such as a held call', () => {
      const message = createMockMessage({
        role: 'assistant',
        content: '',
        parts: [{ kind: 'text', text: 'hi' }],
        error: 'This call was already answered.',
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.getByText('This call was already answered.')).toBeInTheDocument()
    })

    it('shows retry button when onRetry is provided', () => {
      const message = createMockMessage({
        role: 'user',
        error: 'Network error',
      })
      const onRetry = vi.fn()

      render(<ChatMessage {...defaultProps} message={message} onRetry={onRetry} />)

      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    })

    it('calls onRetry with message id when retry button clicked', () => {
      const message = createMockMessage({
        id: 'error-msg-123',
        role: 'user',
        error: 'Network error',
      })
      const onRetry = vi.fn()

      render(<ChatMessage {...defaultProps} message={message} onRetry={onRetry} />)

      fireEvent.click(screen.getByText('Retry'))

      expect(onRetry).toHaveBeenCalledWith('error-msg-123')
      expect(onRetry).toHaveBeenCalledTimes(1)
    })

    it('does not show retry button when onRetry is not provided', () => {
      const message = createMockMessage({
        role: 'user',
        error: 'Network error',
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.getByText('Network error')).toBeInTheDocument()
      expect(screen.queryByText('Retry')).not.toBeInTheDocument()
    })

    it('says when to try again while the service asks to wait, and stops once the wait is over', () => {
      vi.useFakeTimers({ now: Date.UTC(2026, 10, 6, 18, 44, 0) })
      try {
        const message = createMockMessage({
          role: 'user',
          error: 'The usage limit has been reached',
          retryAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
        })
        render(<ChatMessage {...defaultProps} message={message} onRetry={vi.fn()} />)

        expect(screen.getByText('The usage limit has been reached')).toBeInTheDocument()
        expect(screen.getByText(/^Try again/)).toHaveTextContent('Try again in 3h.')

        act(() => {
          vi.advanceTimersByTime(73 * 60_000)
        })
        expect(screen.getByText(/^Try again/)).toHaveTextContent('Try again in 1h 47m.')

        act(() => {
          vi.advanceTimersByTime(2 * 3_600_000)
        })
        expect(screen.queryByText(/^Try again/)).not.toBeInTheDocument()
        expect(screen.getByText('The usage limit has been reached')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })

    it('says nothing of a wait that is already over', () => {
      const message = createMockMessage({
        role: 'user',
        error: 'The usage limit has been reached',
        retryAt: new Date(Date.now() - 60_000).toISOString(),
      })
      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.getByText('The usage limit has been reached')).toBeInTheDocument()
      expect(screen.queryByText(/^Try again/)).not.toBeInTheDocument()
    })
  })

  describe('streaming indicator', () => {
    it('passes isStreaming to Markdown when streaming', () => {
      const message = createMockMessage({
        role: 'assistant',
        content: 'Loading...',
      })

      render(<ChatMessage {...defaultProps} message={message} isStreaming />)

      // Markdown component is rendered for assistant messages
      expect(screen.getByTestId('markdown')).toBeInTheDocument()
    })

    it('renders Markdown for non-streaming assistant messages', () => {
      const message = createMockMessage({
        role: 'assistant',
        content: 'Complete',
      })

      render(<ChatMessage {...defaultProps} message={message} isStreaming={false} />)

      expect(screen.getByTestId('markdown')).toBeInTheDocument()
    })
  })

  describe('edit mode', () => {
    it('shows textarea when isEditing is true', () => {
      const message = createMockMessage({ role: 'user', content: 'Edit me' })

      render(<ChatMessage {...defaultProps} message={message} isEditing />)

      expect(screen.getByRole('textbox')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('Edit your message…')).toBeInTheDocument()
    })

    it('pre-fills textarea with message content', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Original content',
      })

      render(<ChatMessage {...defaultProps} message={message} isEditing />)

      const textarea = screen.getByRole('textbox')
      expect(textarea).toHaveValue('Original content')
    })

    it('shows Cancel and Send buttons in edit mode', () => {
      const message = createMockMessage({ role: 'user' })

      render(<ChatMessage {...defaultProps} message={message} isEditing />)

      expect(screen.getByText('Cancel')).toBeInTheDocument()
      expect(screen.getByText('Send')).toBeInTheDocument()
    })

    it('calls onCancelEdit when Cancel is clicked', () => {
      const message = createMockMessage({ role: 'user' })
      const onCancelEdit = vi.fn()

      render(
        <ChatMessage {...defaultProps} message={message} isEditing onCancelEdit={onCancelEdit} />,
      )

      fireEvent.click(screen.getByText('Cancel'))

      expect(onCancelEdit).toHaveBeenCalledTimes(1)
    })

    it('calls onSaveEdit when Send is clicked', () => {
      const message = createMockMessage({
        id: 'edit-msg',
        role: 'user',
        content: 'Original',
      })
      const onSaveEdit = vi.fn()

      render(<ChatMessage {...defaultProps} message={message} isEditing onSaveEdit={onSaveEdit} />)

      const textarea = screen.getByRole('textbox')
      fireEvent.change(textarea, { target: { value: 'Updated content' } })
      fireEvent.click(screen.getByText('Send'))

      expect(onSaveEdit).toHaveBeenCalledWith('edit-msg', 'Updated content')
    })

    it('calls onSaveEdit when Enter is pressed (without Shift)', () => {
      const message = createMockMessage({
        id: 'edit-msg',
        role: 'user',
        content: 'Original',
      })
      const onSaveEdit = vi.fn()

      render(<ChatMessage {...defaultProps} message={message} isEditing onSaveEdit={onSaveEdit} />)

      const textarea = screen.getByRole('textbox')
      fireEvent.change(textarea, { target: { value: 'New content' } })
      fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })

      expect(onSaveEdit).toHaveBeenCalledWith('edit-msg', 'New content')
    })

    it('does not call onSaveEdit when Shift+Enter is pressed', () => {
      const message = createMockMessage({ role: 'user', content: 'Original' })
      const onSaveEdit = vi.fn()

      render(<ChatMessage {...defaultProps} message={message} isEditing onSaveEdit={onSaveEdit} />)

      const textarea = screen.getByRole('textbox')
      fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })

      expect(onSaveEdit).not.toHaveBeenCalled()
    })

    it('calls onCancelEdit when Escape is pressed', () => {
      const message = createMockMessage({ role: 'user' })
      const onCancelEdit = vi.fn()

      render(
        <ChatMessage {...defaultProps} message={message} isEditing onCancelEdit={onCancelEdit} />,
      )

      const textarea = screen.getByRole('textbox')
      fireEvent.keyDown(textarea, { key: 'Escape' })

      expect(onCancelEdit).toHaveBeenCalledTimes(1)
    })

    it('disables Send button when content is empty', () => {
      const message = createMockMessage({ role: 'user', content: 'Original' })

      render(<ChatMessage {...defaultProps} message={message} isEditing />)

      const textarea = screen.getByRole('textbox')
      fireEvent.change(textarea, { target: { value: '   ' } })

      expect(screen.getByText('Send')).toBeDisabled()
    })
  })

  describe('action buttons', () => {
    it('shows action buttons on hover for user messages', async () => {
      const message = createMockMessage({ role: 'user', content: 'Hoverable' })

      render(<ChatMessage {...defaultProps} message={message} />)

      const messageContainer = screen.getByText('Hoverable').closest('.group')
      if (messageContainer) {
        fireEvent.mouseEnter(messageContainer)
      }

      // Action buttons should become visible
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Copy message' })).toBeInTheDocument()
      })
    })

    it('opens the actions below a status line rather than over it', () => {
      render(<ChatMessage {...defaultProps} status={<button type="button">Remove</button>} />)
      const status = screen.getByRole('button', { name: 'Remove' })
      const copy = screen.getByRole('button', { name: 'Copy message' })
      // The actions hang from the bottom of the column the status sits in.
      expect(copy.closest('.chat-actions')?.parentElement).toContainElement(status)
      expect(status.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('offers no actions of its own when it has none, as in a queue that offers Edit', () => {
      render(
        <ChatMessage
          {...defaultProps}
          actions={false}
          status={<button type="button">Edit</button>}
        />,
      )
      expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Copy message' })).not.toBeInTheDocument()
    })

    it('offers no copy for a failed reply with nothing to copy', () => {
      const message = createMockMessage({ role: 'assistant', content: '', error: 'Rate limited' })
      render(<ChatMessage {...defaultProps} message={message} />)
      expect(screen.queryByRole('button', { name: 'Copy message' })).not.toBeInTheDocument()
    })

    it('shows regenerate button for assistant messages', () => {
      const message = createMockMessage({
        role: 'assistant',
        content: 'Assistant response',
      })
      const onRegenerate = vi.fn()

      render(<ChatMessage {...defaultProps} message={message} onRegenerate={onRegenerate} />)

      expect(screen.getByRole('button', { name: 'Regenerate response' })).toBeInTheDocument()
    })

    it("offers the host's actions on the reader's own message, after Edit", () => {
      const action = { label: 'Branch and edit', icon: <span />, onClick: vi.fn() }
      render(<ChatMessage {...defaultProps} onEdit={vi.fn()} messageActions={() => [action]} />)

      const edit = screen.getByRole('button', { name: 'Edit message' })
      const branch = screen.getByRole('button', { name: 'Branch and edit' })
      expect(edit.compareDocumentPosition(branch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it("leaves the host to decide on another person's prompt, which offers no Edit", () => {
      const theirs = createMockMessage({
        author: { id: 'user-1', username: 'jdoe', name: 'Jane Doe' },
      })
      const messageActions = vi.fn(() => [
        { label: 'Branch and edit', icon: <span />, onClick: vi.fn() },
      ])
      render(
        <ChatMessage
          {...defaultProps}
          message={theirs}
          showAuthor
          currentUsername="me"
          onEdit={vi.fn()}
          messageActions={messageActions}
        />,
      )

      expect(screen.queryByRole('button', { name: 'Edit message' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Branch and edit' })).toBeInTheDocument()
      expect(messageActions).toHaveBeenCalledWith(theirs)
    })
  })

  describe('attachments', () => {
    it('displays attachment indicators when message has attachments', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Message with files',
        attachments: [
          {
            id: 'file-1',
            filename: 'photo.png',
            contentType: 'image/png',
            size: 1024,
            conversationId: 'conv-1',
            uploadedAt: new Date().toISOString(),
          },
          {
            id: 'file-2',
            filename: 'doc.pdf',
            contentType: 'application/pdf',
            size: 2048,
            conversationId: 'conv-1',
            uploadedAt: new Date().toISOString(),
          },
        ],
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      // Should show attachment elements for each attachment
      expect(screen.getByAltText('photo.png')).toBeInTheDocument()
      expect(screen.getByText('doc.pdf')).toBeInTheDocument()
    })

    it('does not show attachment section when no attachments', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'No attachments',
        attachments: [],
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.queryByText('Attachment')).not.toBeInTheDocument()
    })
  })

  describe('author attribution', () => {
    it('renders author name and avatar when showAuthor is true', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Hello',
        author: {
          id: 'user-1',
          username: 'jdoe',
          name: 'Jane Doe',
          avatarUrl: 'https://www.gravatar.com/avatar/test',
        },
      })

      render(<ChatMessage {...defaultProps} message={message} showAuthor currentUsername="other" />)

      const authorLabels = screen.getAllByText('Jane Doe')
      expect(authorLabels.length).toBeGreaterThanOrEqual(1)
      expect(screen.getByTestId('avatar')).toBeInTheDocument()
    })

    it('falls back to username when name is not set', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Hello',
        author: {
          id: 'user-1',
          username: 'jdoe',
        },
      })

      render(<ChatMessage {...defaultProps} message={message} showAuthor currentUsername="other" />)

      const authorLabels = screen.getAllByText('jdoe')
      expect(authorLabels.length).toBeGreaterThanOrEqual(1)
    })

    it("names a person's avatar on hover, and shows an agent author's name without one", () => {
      const person = createMockMessage({
        role: 'user',
        author: { id: 'user-1', username: 'jdoe', name: 'Jane Doe' },
      })
      const agent = createMockMessage({
        role: 'user',
        author: { id: 'main', username: 'main', name: 'Main conversation', kind: 'agent' },
      })

      render(
        <>
          <ChatMessage {...defaultProps} message={person} showAuthor currentUsername="me" />
          <ChatMessage {...defaultProps} message={agent} showAuthor currentUsername="me" />
        </>,
      )

      const avatars = screen.getAllByTestId('avatar')
      expect(avatars).toHaveLength(1)
      expect(avatars[0]).toHaveTextContent('Jane Doe')
      expect(avatars[0]).toHaveAttribute('data-tooltip', 'true')
      expect(screen.getByText('Main conversation')).toBeInTheDocument()
    })

    it('does not render author for current user messages', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'My message',
        author: {
          id: 'user-1',
          username: 'me',
          name: 'Me',
        },
      })

      render(<ChatMessage {...defaultProps} message={message} showAuthor currentUsername="me" />)

      expect(screen.queryByTestId('avatar')).not.toBeInTheDocument()
    })

    it('does not render author for assistant messages', () => {
      const message = createMockMessage({
        role: 'assistant',
        content: 'Response',
        author: {
          id: 'user-1',
          username: 'jdoe',
          name: 'Jane Doe',
        },
      })

      render(<ChatMessage {...defaultProps} message={message} showAuthor />)

      expect(screen.queryByTestId('avatar')).not.toBeInTheDocument()
    })

    it('does not render author when showAuthor is false', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Hello',
        author: {
          id: 'user-1',
          username: 'jdoe',
          name: 'Jane Doe',
        },
      })

      render(<ChatMessage {...defaultProps} message={message} />)

      expect(screen.queryByTestId('avatar')).not.toBeInTheDocument()
    })

    it('left-aligns messages from other users', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Hello from other user',
        author: {
          id: 'user-2',
          username: 'other',
          name: 'Other User',
        },
      })

      const { container } = render(
        <ChatMessage {...defaultProps} message={message} showAuthor currentUsername="me" />,
      )

      // Other user's message should be left-aligned (flex-row, not flex-row-reverse)
      const flexContainer = container.querySelector('.flex-row')
      expect(flexContainer).toBeInTheDocument()
      expect(container.querySelector('.flex-row-reverse')).not.toBeInTheDocument()
    })

    it('right-aligns messages from current user', () => {
      const message = createMockMessage({
        role: 'user',
        content: 'Hello from me',
        author: {
          id: 'user-1',
          username: 'me',
          name: 'Me',
        },
      })

      const { container } = render(
        <ChatMessage {...defaultProps} message={message} showAuthor currentUsername="me" />,
      )

      // Current user's message should be right-aligned
      expect(container.querySelector('.flex-row-reverse')).toBeInTheDocument()
    })
  })

  describe('branch navigator', () => {
    it('shows branch navigator for assistant messages with siblings', () => {
      const parentMsg = createMockMessage({ id: 'parent', role: 'user' })
      const assistantMsg = createMockMessage({
        id: 'assistant-1',
        role: 'assistant',
        parentId: 'parent',
        content: 'Response 1',
      })
      const siblingMsg = createMockMessage({
        id: 'assistant-2',
        role: 'assistant',
        parentId: 'parent',
        content: 'Response 2',
      })

      render(
        <ChatMessage
          {...defaultProps}
          message={assistantMsg}
          allMessages={[parentMsg, assistantMsg, siblingMsg]}
          onNavigateBranch={vi.fn()}
        />,
      )

      expect(screen.getByTestId('branch-navigator')).toBeInTheDocument()
    })

    it('does not show branch navigator for user messages', () => {
      const userMsg = createMockMessage({
        role: 'user',
        content: 'User message',
      })

      render(
        <ChatMessage
          {...defaultProps}
          message={userMsg}
          allMessages={[userMsg]}
          onNavigateBranch={vi.fn()}
        />,
      )

      expect(screen.queryByTestId('branch-navigator')).not.toBeInTheDocument()
    })
  })
})

describe('turn duration row', () => {
  it('shows the duration when there is no reasoning text', () => {
    const message = createMockMessage({
      role: 'assistant',
      content: 'the answer',
      reasoningDuration: 18200,
    })

    render(<ChatMessage {...defaultProps} message={message} />)

    const label = screen.getByText(/Thought for/)
    expect(label).toBeInTheDocument()
    expect(label.closest('button')).toBeNull()
  })

  it('shows a tool call count when only tool parts carry the work', () => {
    const message = createMockMessage({
      role: 'assistant',
      content: 'the answer',
      parts: [
        {
          kind: 'tool_call',
          id: 'c1',
          name: 'search',
          args: '{}',
          status: 'ok',
        },
        {
          kind: 'tool_call',
          id: 'c2',
          name: 'read',
          args: '{}',
          status: 'ok',
        },
      ],
    })

    render(<ChatMessage {...defaultProps} message={message} />)

    const label = screen.getByText('Ran 2 tool calls')
    expect(label).toBeInTheDocument()
    expect(label.closest('button')).toBeNull()
  })

  it('leaves the bare call count off a reply that narrated its calls', () => {
    const message = createMockMessage({
      role: 'assistant',
      content: 'Nothing is billing.',
      parts: [
        { kind: 'text', text: 'Checking costs.' },
        { kind: 'tool_call', id: 'c1', name: 'cost_summary', args: '{}', status: 'ok' },
      ],
    })

    render(<ChatMessage {...defaultProps} message={message} />)

    expect(screen.queryByText('Ran 1 tool call')).not.toBeInTheDocument()
  })

  it('keeps the reasoning row clickable when reasoning text exists', () => {
    const onOpenReasoning = vi.fn()
    const message = createMockMessage({
      role: 'assistant',
      content: 'the answer',
      reasoning: 'because of reasons',
      reasoningDuration: 4000,
    })

    render(<ChatMessage {...defaultProps} message={message} onOpenReasoning={onOpenReasoning} />)

    const label = screen.getByText(/Thought for/)
    const button = label.closest('button')
    expect(button).not.toBeNull()
    fireEvent.click(button!)
    expect(onOpenReasoning).toHaveBeenCalledWith('because of reasons', 4000)
  })

  it('opens the reasoning in place when the host does not show it', () => {
    const message = createMockMessage({
      role: 'assistant',
      content: 'the answer',
      reasoning: 'because of reasons',
      reasoningDuration: 4000,
    })

    render(<ChatMessage {...defaultProps} message={message} />)

    const button = screen.getByText(/Thought for/).closest('button')!
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('because of reasons')).not.toBeInTheDocument()
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('because of reasons')).toBeInTheDocument()
    fireEvent.click(button)
    expect(screen.queryByText('because of reasons')).not.toBeInTheDocument()
  })
})

describe('a turn someone else started', () => {
  const bob = { id: 'u-bob', username: 'bob', name: 'Bob' }
  const ask = createMockMessage({ id: 'ask', role: 'user', content: 'stop gpu-a', author: bob })
  const paused = createMockMessage({
    id: 'paused',
    role: 'assistant',
    parentId: 'ask',
    content: '',
    parts: [
      { kind: 'tool_call', id: 'c1', name: 'stop_cluster', args: '{}', status: 'waiting' },
      { kind: 'approval', id: 'c1', approvalKind: 'confirm', subject: 'call' },
    ],
  })
  const answer = createMockMessage({
    id: 'answer',
    role: 'assistant',
    parentId: 'paused',
    content: 'It is stopping.',
    parts: [{ kind: 'tool_call', id: 'c2', name: 'list_clusters', args: '{}', status: 'ok' }],
  })
  const props = {
    ...defaultProps,
    allMessages: [ask, paused, answer],
    showAuthor: true,
    onApprovalAnswer: vi.fn(),
  }

  it('says whose access its tools ran with, through a resumed reply', () => {
    render(<ChatMessage {...props} message={answer} currentUsername="ada" />)

    expect(screen.getByText('Ran 1 tool call as Bob')).toBeInTheDocument()
  })

  it('leaves a held call to the person who asked for it', () => {
    render(<ChatMessage {...props} message={paused} currentUsername="ada" />)

    const parts = screen.getByTestId('agent-parts-mock')
    expect(parts).toHaveAttribute('data-answerable', 'false')
    expect(parts).toHaveAttribute('data-waiting-on', 'Bob')
  })

  it('lets the person who asked answer it', () => {
    render(<ChatMessage {...props} message={paused} currentUsername="bob" />)

    const parts = screen.getByTestId('agent-parts-mock')
    expect(parts).toHaveAttribute('data-answerable', 'true')
    expect(parts).toHaveAttribute('data-waiting-on', '')
  })
})

describe("an agent's reply", () => {
  const continuing = { continues: false, continued: false, parts: undefined, said: undefined }
  const reply = createMockMessage({
    id: 'turn-1',
    role: 'assistant',
    content: null,
    model: 'opus',
    timestamp: '2026-10-18T10:00:00Z',
    parts: [
      { kind: 'text', text: 'Stopping gpu-a.' },
      { kind: 'tool_call', id: 'c1', name: 'Bash', args: '{}', status: 'ok' },
      { kind: 'text', text: 'It is stopped.' },
    ],
  })

  it('offers copy of what it said, its model, and regenerate where the host supports it', () => {
    const onRegenerate = vi.fn()
    render(<ChatMessage {...defaultProps} message={reply} onRegenerate={onRegenerate} />)

    expect(screen.getByTestId('agent-parts-mock')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument()
    expect(screen.getByText('opus')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /regenerate/i }))
    expect(onRegenerate).toHaveBeenCalledWith('turn-1')
  })

  it('shows no actions while it streams', () => {
    render(<ChatMessage {...defaultProps} message={reply} isStreaming />)
    expect(screen.queryByRole('button', { name: /copy/i })).not.toBeInTheDocument()
  })

  it("offers the host's actions after its own, for the reply the host gave", () => {
    const onClick = vi.fn()
    const messageActions = vi.fn(() => [{ label: 'Branch from here', icon: <span />, onClick }])
    render(<ChatMessage {...defaultProps} message={reply} messageActions={messageActions} />)

    const copy = screen.getByRole('button', { name: /copy/i })
    const action = screen.getByRole('button', { name: 'Branch from here' })
    expect(copy.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(action)
    expect(messageActions).toHaveBeenCalledWith(reply)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it("offers the host's actions under a reply that only ran tools, with nothing to copy", () => {
    const ran = createMockMessage({
      role: 'assistant',
      content: null,
      parts: [{ kind: 'tool_call', id: 'c1', name: 'Bash', args: '{}', status: 'ok' }],
    })
    const action = { label: 'Branch from here', icon: <span />, onClick: vi.fn() }
    render(<ChatMessage {...defaultProps} message={ran} messageActions={() => [action]} />)

    expect(screen.queryByRole('button', { name: /copy/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Branch from here' })).toBeInTheDocument()
  })

  it("holds a host's action the host has marked unavailable", () => {
    const action = { label: 'Branch from here', icon: <span />, onClick: vi.fn(), disabled: true }
    render(<ChatMessage {...defaultProps} message={reply} messageActions={() => [action]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Branch from here' }))
    expect(screen.getByRole('button', { name: 'Branch from here' })).toBeDisabled()
    expect(action.onClick).not.toHaveBeenCalled()
  })

  it.each([
    ['while it streams', { isStreaming: true }],
    ['while the next message continues it', { seam: { ...continuing, continued: true } }],
  ])('asks the host nothing %s, as it shows no actions', (_, props) => {
    const messageActions = vi.fn(() => [])
    render(
      <ChatMessage {...defaultProps} message={reply} messageActions={messageActions} {...props} />,
    )
    expect(messageActions).not.toHaveBeenCalled()
  })
})
