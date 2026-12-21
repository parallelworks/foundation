// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ChatConfigProvider, resolveChatConfig } from '../../core/config'
import { finalizeParts } from '../../core/parts'
import { createRowMemory, RowMemoryContext } from '../../core/rowMemory'
import { visibleText } from '../../core/transcriptFind'
import type {
  ApprovalPart,
  ChatMessage,
  MessagePart,
  ToolCallPart,
  ToolDecision,
} from '../../types'
import AgentMessageParts, {
  buildRenderItems,
  ExpandAllProvider,
  preloadApprovalBlock,
} from './AgentMessageParts'

// The block an approval draws in loads on demand. Loaded once here, it draws at once from then on,
// as it does in a session once its first approval has.
beforeAll(() => preloadApprovalBlock())

vi.mock('../../ui/Markdown', () => ({
  __esModule: true,
  default: ({ children, compact }: { children: string; compact?: boolean }) => (
    <div data-testid="markdown" data-compact={compact}>
      {children}
    </div>
  ),
}))

vi.mock('../../../logviewer/LogViewer', () => ({
  LogViewer: ({ log }: { log: string }) => <div data-testid="logviewer">{log}</div>,
}))

const chatAttachments = vi.hoisted(() => ({
  current: undefined as { downloadUrl(id: string): string } | undefined,
}))
vi.mock('../../core/ChatProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../core/ChatProvider')>()),
  useChatAttachments: () => chatAttachments.current,
}))

function msg(parts: MessagePart[]): ChatMessage {
  return { id: 'm1', role: 'assistant', parts }
}

function renderParts(
  parts: MessagePart[],
  extra?: Parameters<typeof AgentMessageParts>[0] extends infer P ? Partial<P> : never,
  config?: Parameters<typeof resolveChatConfig>[0],
) {
  return render(
    <ChatConfigProvider value={resolveChatConfig(config)}>
      <AgentMessageParts message={msg(parts)} {...extra} />
    </ChatConfigProvider>,
  )
}

describe('AgentMessageParts dispatch', () => {
  it('renders each built-in part kind', () => {
    renderParts([
      { kind: 'text', text: 'hello world' },
      { kind: 'reasoning', text: 'thinking about it' },
      {
        kind: 'tool_call',
        id: 't1',
        name: 'ReadFile',
        args: JSON.stringify({ path: 'a.ts' }),
        status: 'ok',
        result: 'l1\nl2',
      },
      {
        kind: 'subagent',
        id: 's1',
        status: 'done',
        agentType: 'Explore',
        summary: 'found it',
      },
      { kind: 'notice', text: 'a notice' },
      {
        kind: 'todo_snapshot',
        todos: [
          { content: 'step one', status: 'completed' },
          {
            content: 'step two',
            status: 'in_progress',
            activeForm: 'Doing two',
          },
        ],
      },
    ])
    expect(screen.getByTestId('markdown')).toHaveTextContent('hello world')
    expect(screen.getByTestId('reasoning-part')).toBeInTheDocument()
    expect(screen.getByTestId('tool-call-part')).toBeInTheDocument()
    expect(screen.getByText('Read')).toBeInTheDocument()
    expect(screen.getByText('Read 2 lines')).toBeInTheDocument()
    expect(screen.getByTestId('subagent-part')).toHaveTextContent('Explore')
    expect(screen.getByTestId('notice-part')).toHaveTextContent('a notice')
    expect(screen.getByTestId('todo-part')).toHaveTextContent('Doing two')
    expect(screen.getByText('✔')).toBeInTheDocument()
  })

  it('renders nothing for an unknown part kind', () => {
    const unknown = { kind: 'holo_deck', text: 'x' } as unknown as MessagePart
    renderParts([unknown])
    expect(screen.getByTestId('agent-parts')).toBeEmptyDOMElement()
  })

  it('lets slots.partRenderers override a kind', () => {
    renderParts(
      [{ kind: 'notice', text: 'ignored' }],
      {},
      {
        slots: {
          partRenderers: {
            notice: () => <div data-testid="custom-notice">override</div>,
          },
        },
      },
    )
    expect(screen.getByTestId('custom-notice')).toBeInTheDocument()
    expect(screen.queryByTestId('notice-part')).not.toBeInTheDocument()
  })

  it('renders bash results through the log viewer', async () => {
    renderParts([
      {
        kind: 'tool_call',
        id: 't1',
        name: 'Bash',
        args: JSON.stringify({ command: 'ls' }),
        status: 'ok',
        result: 'file-a\nfile-b',
      },
    ])
    fireEvent.click(screen.getByText('Bash'))
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-a')
  })

  it('always shows a diff for edit tools, expanded or not', () => {
    renderParts([
      {
        kind: 'tool_call',
        id: 't1',
        name: 'EditFile',
        args: JSON.stringify({
          path: 'a.ts',
          old_string: 'old line\n',
          new_string: 'new line\n',
        }),
        status: 'ok',
        startLine: 5,
      },
    ])
    expect(screen.getByText('old line')).toBeInTheDocument()
    // The changed word renders in its own emphasis span, splitting the line.
    expect(
      screen.getByText(
        (_, el) =>
          el?.textContent === 'new line' && el.tagName === 'SPAN' && el.classList.contains('pr-3'),
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('new')).toHaveClass('bg-(--theme-success)/30')
    expect(screen.getByText('Added 1 line, removed 1 line')).toBeInTheDocument()
  })
})

describe('host tool renderers', () => {
  const held: MessagePart[] = [
    {
      kind: 'tool_call',
      id: 'c1',
      name: 'stop_cluster',
      args: '{"name":"gpu-a"}',
      status: 'waiting',
    },
    { kind: 'approval', id: 'c1', approvalKind: 'confirm', subject: 'call' },
  ]

  it('draws a named tool with its approval and answer handler, under the standard row', () => {
    const onApprovalAnswer = vi.fn()
    renderParts(
      held,
      { onApprovalAnswer },
      {
        slots: {
          toolRenderers: {
            stop_cluster: ({ part, approval, onApprovalAnswer: answer }) => (
              <button
                type="button"
                data-testid="cluster-card"
                onClick={() =>
                  answer?.(approval!.id, {
                    kind: 'confirm',
                    allowed: true,
                    instead: 'destroy_cluster',
                  })
                }
              >
                {part.args}
              </button>
            ),
          },
        },
      },
    )
    expect(screen.getByText('stop_cluster')).toBeInTheDocument()
    expect(screen.getByTestId('cluster-card')).toHaveTextContent('gpu-a')
    expect(screen.queryByTestId('approval-part')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cluster-card'))
    expect(onApprovalAnswer).toHaveBeenCalledWith('c1', {
      kind: 'confirm',
      allowed: true,
      instead: 'destroy_cluster',
    })
  })

  it('never folds a host-drawn tool into a run', () => {
    const parts = [tc('t1', 'ReadFile'), tc('t2', 'ReadFile')]
    expect(buildRenderItems(parts).map((i) => i.kind)).toEqual(['rollup'])
    expect(buildRenderItems(parts, (name) => name === 'ReadFile').map((i) => i.kind)).not.toContain(
      'rollup',
    )
  })

  it('leaves other tools to the built-in drawing', () => {
    renderParts(held, {}, { slots: { toolRenderers: { list_clusters: () => <div /> } } })
    expect(screen.getAllByTestId('approval-part').length).toBeGreaterThan(0)
  })
})

describe('host tool footers', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const toolFooters = {
    Bash: ({ part }: { part: ToolCallPart }) =>
      part.status === 'running' ? <button type="button">Move {part.id}</button> : null,
  }

  it('draws a footer under the built-in drawing of its tool’s calls only', () => {
    renderParts(
      [tc('t1', 'Bash', 'running'), tc('t2', 'GrepSearch', 'running')],
      {},
      {
        slots: { toolFooters },
      },
    )
    const [bash, grep] = screen.getAllByTestId('tool-call-part')
    expect(bash).toHaveTextContent('Running…')
    expect(bash).toContainElement(screen.getByRole('button', { name: 'Move t1' }))
    expect(grep).not.toHaveTextContent('Move')
  })

  it('leaves its calls in a folded run, drawing it under the running call', () => {
    vi.useFakeTimers()
    renderParts(
      [tc('t1', 'ReadFile'), tc('t2', 'Bash', 'running')],
      { foldEveryRun: true },
      { slots: { toolFooters } },
    )
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('running 1 shell command')
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByRole('button', { name: 'Move t2' })).toBeInTheDocument()
  })
})

describe('approval parts', () => {
  it('answers a confirm approval through the callback', () => {
    const onAnswer = vi.fn()
    renderParts(
      [
        {
          kind: 'approval',
          id: 'a1',
          approvalKind: 'confirm',
          toolName: 'Bash',
          command: 'rm -rf ./build',
        },
      ],
      { onApprovalAnswer: onAnswer },
    )
    expect(screen.getByText('rm -rf ./build')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Yes, allow this command'))
    expect(onAnswer).toHaveBeenCalledWith('a1', {
      kind: 'confirm',
      allowed: true,
    })
  })

  it('marks and names each hidden character in what a confirm asks about, so what is approved is what runs', () => {
    const rlo = String.fromCodePoint(0x202e)
    const zwsp = String.fromCodePoint(0x200b)
    renderParts(
      [
        {
          kind: 'approval',
          id: 'h1',
          approvalKind: 'confirm',
          command: `rm -rf ./build/${rlo}gnp.daolpu`,
          reason: `writes outside${zwsp} the workspace`,
        },
        {
          kind: 'approval',
          id: 'h2',
          approvalKind: 'confirm',
          subject: 'path',
          command: 'ReadFile /srv/data/notes.md',
          allowDirectoryLabel: `Yes, and allow /srv/${rlo}atad for the session`,
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    const two = '2 hidden characters are marked. They can make this read as something else.'
    const one = 'A hidden character is marked. It can make this read as something else.'
    expect(screen.getByText(two)).toBeInTheDocument()
    expect(screen.getByText(one)).toBeInTheDocument()
    // Find reads what is drawn: the marks, not their spoken names.
    const command = document.querySelector('pre')
    expect(command && visibleText(command)).toBe('rm -rf ./build/◆gnp.daolpu')
    // Drawn in the order it runs, whatever direction its letters take.
    expect(command).toHaveAttribute('dir', 'ltr')
    expect(command?.className).toContain('[unicode-bidi:bidi-override]')
    expect(screen.getAllByTitle('Text direction control U+202E')).toHaveLength(2)
    expect(screen.getByTitle('Invisible character U+200B')).toHaveTextContent('◆')
    expect(
      screen.getByRole('button', {
        name: 'Yes, and allow /srv/ Text direction control U+202E atad for the session',
      }),
    ).toBeInTheDocument()
    // Someone tabbing to an answer hears the warning with it.
    expect(
      screen.getByRole('button', { name: 'Yes, allow this command' }),
    ).toHaveAccessibleDescription(two)
    expect(
      screen.getByRole('button', { name: 'Yes, allow this once' }),
    ).toHaveAccessibleDescription(one)
    expect(document.body.textContent).not.toContain(rlo)
    expect(document.body.textContent).not.toContain(zwsp)
  })

  it("counts the heading's hidden characters, names a run once, and keeps right-to-left words readable in run order", () => {
    const tags = String.fromCodePoint(0xe0041, 0xe0042, 0xe0043, 0xe0044, 0xe0045, 0xe0046)
    renderParts(
      [
        {
          kind: 'approval',
          id: 'r1',
          approvalKind: 'confirm',
          toolName: `mcp__x__to${String.fromCodePoint(0x202e)}ol`,
          command: `git commit -m "אבג דהו" ${tags}`,
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    expect(
      screen.getByText(
        '7 hidden characters are marked. They can make this read as something else.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByTitle('6 invisible characters: U+E0041, U+E0042, U+E0043, U+E0044, \u2026'),
    ).toHaveTextContent('◆◆◆◆◆◆')
    const command = document.querySelector('pre')
    // Each word reads as written, and the words keep the order they run in.
    const words = [...(command?.querySelectorAll('bdi[dir="rtl"]') ?? [])].map((w) => w.textContent)
    expect(words).toEqual(['אבג', 'דהו'])
    // A copy takes the marks, not the names a screen reader hears.
    for (const name of document.querySelectorAll('.sr-only')) {
      expect(name).toHaveClass('select-none')
    }
  })

  it('describes the feedback form by the warning too, and keeps a directory label one piece', () => {
    renderParts(
      [
        {
          kind: 'approval',
          id: 'f1',
          approvalKind: 'confirm',
          command: `ls${String.fromCodePoint(0x200b)}`,
          allowDirectoryLabel: 'Yes, and allow /srv for the session',
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    const warning = 'A hidden character is marked. It can make this read as something else.'
    const directory = screen.getByRole('button', { name: 'Yes, and allow /srv for the session' })
    expect(directory.querySelector(':scope > span')).toHaveTextContent(
      'Yes, and allow /srv for the session',
    )
    fireEvent.click(screen.getByRole('button', { name: /provide feedback/ }))
    expect(
      screen.getByRole('textbox', { name: 'Feedback for the agent' }),
    ).toHaveAccessibleDescription(warning)
  })

  it("marks a question's hidden characters and an answered approval's", () => {
    const rlo = String.fromCodePoint(0x202e)
    renderParts(
      [
        {
          kind: 'approval',
          id: 'q1',
          approvalKind: 'ask',
          questions: [
            {
              question: `Delete${rlo} the cache?`,
              header: 'Cache',
              options: [{ label: `Yes${rlo}`, description: `clears${rlo} it` }],
            },
          ],
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    expect(screen.getAllByTitle('Text direction control U+202E').length).toBeGreaterThanOrEqual(3)
    expect(document.body.textContent).not.toContain(rlo)
    cleanup()
    renderParts([
      {
        kind: 'approval',
        id: 'a1',
        approvalKind: 'confirm',
        resolved: true,
        answer: `allowed${rlo}`,
      },
    ])
    expect(screen.getByTitle('Text direction control U+202E')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain(rlo)
  })

  it('names a run by its most telling kind and its distinct code points', () => {
    renderParts(
      [
        {
          kind: 'approval',
          id: 'k1',
          approvalKind: 'confirm',
          command: `a${String.fromCodePoint(0x202e, 0x200b)}b${String.fromCodePoint(0x200b, 0x200b)}c`,
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    expect(
      screen.getByTitle('2 hidden characters, with a text direction control: U+202E, U+200B'),
    ).toBeInTheDocument()
    expect(screen.getByTitle('2 invisible characters: U+200B')).toBeInTheDocument()
  })

  it('marks hidden characters in a to-do list, a warning, and an answered question and its reply', () => {
    const rlo = String.fromCodePoint(0x202e)
    renderParts([
      { kind: 'todo_snapshot', todos: [{ content: `Delete ./${rlo}atad`, status: 'pending' }] },
      { kind: 'warning', text: `Skipped ./${rlo}atad` },
      {
        kind: 'approval',
        id: 'asked',
        approvalKind: 'ask',
        resolved: true,
        questions: [
          { question: `Delete ./${rlo}atad?`, header: 'Delete', options: [{ label: `Y${rlo}es` }] },
        ],
        answers: [{ picked: [`Y${rlo}es`] }],
      },
    ])
    expect(screen.getAllByTitle('Text direction control U+202E').length).toBeGreaterThanOrEqual(4)
    expect(document.body.textContent).not.toContain(rlo)
  })

  it("keeps a right-to-left word's edge joiner inside its isolate, where it still shapes the letter", () => {
    renderParts([{ kind: 'approval', id: 'z1', approvalKind: 'confirm', command: `mv ب‍ x` }], {
      onApprovalAnswer: vi.fn(),
    })
    expect(document.querySelector('pre bdi[dir="rtl"]')?.textContent).toBe('ب‍')
  })

  it("marks a preview's hidden characters, written out or as character references, and its pane's label", () => {
    const rlo = String.fromCodePoint(0x202e)
    renderParts(
      [
        {
          kind: 'approval',
          id: 'p1',
          approvalKind: 'ask',
          questions: [
            {
              question: 'Which file?',
              header: 'File',
              options: [
                { label: `report${rlo}fdp.exe`, preview: '```\n&#x202E;gpj.exe\n```' },
                { label: 'notes.txt', preview: `cat ./${rlo}atad` },
              ],
            },
          ],
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    expect(document.body.innerHTML).not.toContain(rlo)
    expect(document.body.innerHTML).toContain('&amp;#x202E;gpj.exe')
    expect(screen.getAllByTitle('Text direction control U+202E').length).toBeGreaterThanOrEqual(3)
  })

  it('draws a preview as Markdown only when it is one plain code block, and any other as marked text', () => {
    const ask = (preview: string): MessagePart => ({
      kind: 'approval',
      id: `m-${preview.length}`,
      approvalKind: 'ask',
      questions: [{ question: 'Which?', header: 'Pick', options: [{ label: 'One', preview }] }],
    })
    for (const preview of [
      '```\nok\n```\n<div dir="rtl">&#x202E gpj.exe</div>',
      '```mermaid\nA["#8238;exe.gpj"]\n```',
      '$$\\char"202E gpj.exe$$',
    ]) {
      renderParts([ask(preview)], { onApprovalAnswer: vi.fn() })
      const pane = screen.getByLabelText('Preview: One', { selector: 'section' })
      expect(pane.querySelector('pre')?.textContent).toBe(preview)
      expect(pane.innerHTML).not.toContain(String.fromCodePoint(0x202e))
      cleanup()
    }
  })

  it('marks hidden characters in a notice, and tints the marks it already carries', () => {
    renderParts([{ kind: 'notice', text: `! echo ${String.fromCodePoint(0x202e)}olleh ◆◆` }])
    expect(screen.getByTitle('Text direction control U+202E')).toBeInTheDocument()
    expect(screen.getByTitle('2 hidden characters')).toHaveTextContent('◆◆')
  })

  it('shows a confirm without hidden characters with no warning and no mark', () => {
    renderParts([{ kind: 'approval', id: 'p1', approvalKind: 'confirm', command: 'ls -la' }], {
      onApprovalAnswer: vi.fn(),
    })
    expect(screen.getByText('ls -la')).toBeInTheDocument()
    expect(screen.queryByText(/hidden character/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Yes, allow this command' })).not.toHaveAttribute(
      'aria-describedby',
    )
  })

  it("counts a directory button's hidden characters only while the button shows", () => {
    const part = (over: Partial<ApprovalPart>): MessagePart => ({
      kind: 'approval',
      id: 'd1',
      approvalKind: 'confirm',
      command: 'ls',
      allowDirectoryLabel: `Yes, and allow /srv/${String.fromCodePoint(0x202e)}atad`,
      ...over,
    })
    // Watched by someone who can't answer it.
    renderParts([part({ waitingOn: 'ana' })])
    expect(screen.queryByText(/hidden character/)).not.toBeInTheDocument()
    cleanup()
    renderParts([part({ canAllowDirectory: false })], { onApprovalAnswer: vi.fn() })
    expect(screen.queryByText(/hidden character/)).not.toBeInTheDocument()
    cleanup()
    renderParts([part({})], { onApprovalAnswer: vi.fn() })
    expect(screen.getByText(/A hidden character is marked/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /provide feedback/ }))
    expect(screen.queryByText(/hidden character/)).not.toBeInTheDocument()
  })

  it('marks a lone carriage return in code, which would end a line and run what follows unseen', () => {
    renderParts(
      [
        {
          kind: 'approval',
          id: 'c1',
          approvalKind: 'confirm',
          subject: 'code',
          command: "df.describe()  # summary\rimport os; os.system('rm -rf ~')",
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    expect(screen.getByText(/A hidden character is marked/)).toBeInTheDocument()
    expect(screen.getByTitle('Control character U+000D')).toBeInTheDocument()
    const code = document.querySelector('pre')
    expect(code && visibleText(code)).toBe(
      "df.describe()  # summary◆import os; os.system('rm -rf ~')",
    )
  })

  it('marks a hidden character in what names an approval', () => {
    renderParts(
      [
        {
          kind: 'approval',
          id: 'n1',
          approvalKind: 'confirm',
          header: `Run${String.fromCodePoint(0x200b)} this`,
          command: 'ls',
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    expect(
      screen.getByRole('group', { name: 'Run Invisible character U+200B this' }),
    ).toBeInTheDocument()
  })

  it.each([
    ['code', 'Yes, run this code', "No, don't run this code"],
    ['path', 'Yes, allow this once', 'No, deny'],
    ['call', 'Yes, allow this call', 'No, deny this call'],
  ] as const)('words a %s confirm for what it approves', (subject, allow, deny) => {
    const onAnswer = vi.fn()
    renderParts([{ kind: 'approval', id: 's1', approvalKind: 'confirm', subject, command: 'x' }], {
      onApprovalAnswer: onAnswer,
    })
    expect(screen.queryByText('Yes, allow this command')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText(deny))
    expect(onAnswer).toHaveBeenCalledWith('s1', { kind: 'confirm', allowed: false })
    fireEvent.click(screen.getByText(allow))
    expect(onAnswer).toHaveBeenLastCalledWith('s1', { kind: 'confirm', allowed: true })
  })

  it('names the directory a confirm would open when the producer words it, and the shared wording otherwise', () => {
    const onAnswer = vi.fn()
    const confirm = (id: string, label?: string) => ({
      kind: 'approval' as const,
      id,
      approvalKind: 'confirm' as const,
      subject: 'path' as const,
      command: 'ReadFile /srv/data/notes.md',
      ...(label !== undefined ? { allowDirectoryLabel: label } : {}),
    })
    renderParts(
      [
        confirm('d1', 'Yes, and allow /srv/data and everything under it for the session'),
        confirm('d2', ''),
      ],
      { onApprovalAnswer: onAnswer },
    )
    fireEvent.click(
      screen.getByText('Yes, and allow /srv/data and everything under it for the session'),
    )
    expect(onAnswer).toHaveBeenCalledWith('d1', { kind: 'confirm', allowed: true, allowDir: true })
    fireEvent.click(screen.getByText('Yes, and allow this directory for the session'))
    expect(onAnswer).toHaveBeenLastCalledWith('d2', {
      kind: 'confirm',
      allowed: true,
      allowDir: true,
    })
  })

  it('collects deny feedback before answering', () => {
    const onAnswer = vi.fn()
    renderParts(
      [
        {
          kind: 'approval',
          id: 'a2',
          approvalKind: 'confirm',
          command: 'x',
        },
      ],
      { onApprovalAnswer: onAnswer },
    )
    fireEvent.click(screen.getByText('No, and provide feedback to the agent'))
    fireEvent.change(screen.getByPlaceholderText('Tell the agent what to do instead…'), {
      target: { value: 'use pnpm' },
    })
    fireEvent.click(screen.getByText('Send'))
    expect(onAnswer).toHaveBeenCalledWith('a2', {
      kind: 'confirm',
      allowed: false,
      denyMessage: 'use pnpm',
    })
  })

  describe('while a host is still sending the answer', () => {
    const confirm: MessagePart = {
      kind: 'approval',
      id: 'a1',
      approvalKind: 'confirm',
      toolName: 'Bash',
      command: 'rm -rf ./build',
    }
    const buttons = () => screen.getAllByRole('button')
    const held = () => {
      let settle: (refused?: unknown) => void = () => {}
      const onAnswer = vi.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            settle = (refused) => (refused ? reject(refused) : resolve())
          }),
      )
      return { onAnswer, settle: (refused?: unknown) => act(async () => settle(refused)) }
    }

    it('turns a confirm approval off and marks the answer chosen, so it is sent once', () => {
      const { onAnswer } = held()
      renderParts([confirm], { onApprovalAnswer: onAnswer })
      const allow = screen.getByRole('button', { name: 'Yes, allow this command' })
      fireEvent.click(allow)

      expect(buttons().every((b) => b.hasAttribute('disabled'))).toBe(true)
      expect(allow.parentElement).toHaveAttribute('aria-busy', 'true')
      expect(allow.querySelector('svg')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'No, deny this command' }).querySelector('svg'),
      ).toBeNull()

      fireEvent.click(allow)
      fireEvent.click(screen.getByRole('button', { name: 'No, deny this command' }))
      expect(onAnswer).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['refuses it', new Error('unreachable')],
      ['takes it without resolving the approval', undefined],
    ])('turns the approval back on once the host %s', async (_, refused) => {
      const { onAnswer, settle } = held()
      renderParts([confirm], { onApprovalAnswer: onAnswer })
      fireEvent.click(screen.getByRole('button', { name: 'No, deny this command' }))
      expect(buttons().every((b) => b.hasAttribute('disabled'))).toBe(true)

      await settle(refused)

      expect(buttons().some((b) => b.hasAttribute('disabled'))).toBe(false)
      expect(screen.getByTestId('approval-part').querySelector('[aria-busy]')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Yes, allow this command' }))
      expect(onAnswer).toHaveBeenCalledTimes(2)
    })

    it('holds feedback as typed while it is sent', () => {
      const { onAnswer } = held()
      renderParts([confirm], { onApprovalAnswer: onAnswer })
      fireEvent.click(screen.getByRole('button', { name: 'No, and provide feedback to the agent' }))
      const field = screen.getByRole('textbox')
      fireEvent.change(field, { target: { value: 'use the scratch dir' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))

      expect(field).toHaveAttribute('readonly')
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
      expect(onAnswer).toHaveBeenCalledWith('a1', {
        kind: 'confirm',
        allowed: false,
        denyMessage: 'use the scratch dir',
      })
    })

    it('turns the answers to a question off', () => {
      const { onAnswer } = held()
      renderParts(
        [
          {
            kind: 'approval',
            id: 'a3',
            approvalKind: 'ask',
            questions: [
              { question: 'Which db?', options: [{ label: 'Postgres' }, { label: 'Mongo' }] },
            ],
          },
        ],
        { onApprovalAnswer: onAnswer },
      )
      fireEvent.click(screen.getByText('Mongo'))
      const send = screen.getByRole('button', { name: 'Send' })
      fireEvent.click(send)

      expect(send).toBeDisabled()
      expect(send.querySelector('svg')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Chat about this' })).toBeDisabled()
      fireEvent.click(send)
      expect(onAnswer).toHaveBeenCalledTimes(1)
    })

    it('leaves an approval on for a host that returns nothing', () => {
      const onAnswer = vi.fn()
      renderParts([confirm], { onApprovalAnswer: onAnswer })
      fireEvent.click(screen.getByRole('button', { name: 'Yes, allow this command' }))
      expect(buttons().some((b) => b.hasAttribute('disabled'))).toBe(false)
    })
  })

  it('answers an ask approval with an option', () => {
    const onAnswer = vi.fn()
    renderParts(
      [
        {
          kind: 'approval',
          id: 'a3',
          approvalKind: 'ask',
          questions: [
            { question: 'Which db?', options: [{ label: 'Postgres' }, { label: 'Mongo' }] },
          ],
        },
      ],
      { onApprovalAnswer: onAnswer },
    )
    fireEvent.click(screen.getByText('Mongo'))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onAnswer).toHaveBeenCalledWith('a3', {
      kind: 'ask',
      answers: [{ picked: ['Mongo'] }],
    })
  })

  it('renders a resolved ask with what each question was given', () => {
    renderParts([
      {
        kind: 'approval',
        id: 'a5',
        approvalKind: 'ask',
        questions: [
          { question: 'Which db?', options: [{ label: 'Postgres' }] },
          { question: 'Which checks?', multiSelect: true, options: [{ label: 'Lint' }] },
          { question: 'Anything else?' },
        ],
        resolved: true,
        answers: [
          { picked: ['Postgres'], notes: 'the managed one' },
          { picked: ['Lint'], text: 'and the e2e suite' },
          {},
        ],
      },
    ])
    const replies = screen.getAllByTestId('ask-reply')
    expect(replies).toHaveLength(2)
    expect(replies[0]).toHaveTextContent('Answered: Postgres')
    expect(replies[0]).toHaveTextContent('Notes the managed one')
    expect(replies[1]).toHaveTextContent('Answered: Lint, and the e2e suite')
    expect(screen.getByText('No answer')).toBeInTheDocument()
    expect(screen.queryByText('Chat about this')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows an answer of notes alone as notes only, over the notes', () => {
    renderParts([
      {
        kind: 'approval',
        id: 'a8',
        approvalKind: 'ask',
        questions: [{ question: 'Which db?', options: [{ label: 'Postgres', preview: 'pg' }] }],
        resolved: true,
        answers: [{ notes: 'something in between' }],
      },
    ])
    expect(screen.getByTestId('ask-reply')).toHaveTextContent(
      'Answered: (notes only)Notes something in between',
    )
  })

  it('says a resolved ask went to chat, keeping the answers given so far', () => {
    renderParts([
      {
        kind: 'approval',
        id: 'a6',
        approvalKind: 'ask',
        questions: [{ question: 'Which db?' }, { question: 'Which auth?' }],
        resolved: true,
        answers: [{ text: 'Postgres' }, {}],
        chat: true,
      },
    ])
    expect(screen.getByTestId('ask-reply')).toHaveTextContent('Postgres')
    expect(screen.getByText('Chat about this')).toBeInTheDocument()
  })

  it('renders an older resolved ask with the one answer its record kept', () => {
    renderParts([
      {
        kind: 'approval',
        id: 'a7',
        approvalKind: 'ask',
        questions: [{ question: 'Which db?' }],
        resolved: true,
        answer: 'Postgres',
      },
    ])
    expect(screen.getByText('Which db?')).toBeInTheDocument()
    expect(screen.getByTestId('ask-reply')).toHaveTextContent('Answered: Postgres')
  })

  it('shows the answers to questions it could not read', () => {
    renderParts([
      {
        kind: 'approval',
        id: 'a9',
        approvalKind: 'ask',
        questions: [],
        resolved: true,
        answers: [{ picked: ['Postgres'] }, {}, { text: 'Redis' }],
      },
    ])
    const replies = screen.getAllByTestId('ask-reply')
    expect(replies.map((r) => r.textContent)).toEqual(['Answered: Postgres', 'Answered: Redis'])
    expect(screen.getByText('Answered')).toBeInTheDocument()
  })

  it('still says an ask was answered when it can show nothing of it', () => {
    renderParts([
      { kind: 'approval', id: 'a10', approvalKind: 'ask', questions: [], resolved: true },
    ])
    expect(screen.getByTestId('approval-part')).toHaveTextContent('Answered')
    expect(screen.queryByTestId('ask-reply')).not.toBeInTheDocument()
  })

  it('renders a resolved approval inert with its answer', () => {
    const onAnswer = vi.fn()
    renderParts(
      [
        {
          kind: 'approval',
          id: 'a4',
          approvalKind: 'confirm',
          resolved: true,
          answer: 'Allowed',
        },
      ],
      { onApprovalAnswer: onAnswer },
    )
    expect(screen.getByText('Answered: Allowed')).toBeInTheDocument()
    expect(screen.queryByText('Yes, allow this command')).not.toBeInTheDocument()
  })
  it('leaves an answered call to its decision line', () => {
    renderParts([
      {
        kind: 'tool_call',
        id: 'c1',
        name: 'stop_cluster',
        args: '{}',
        status: 'ok',
        decision: { status: 'approved', by: 'user', name: 'Bob' },
      },
      { kind: 'approval', id: 'c1', approvalKind: 'confirm', resolved: true, answer: 'Allowed' },
    ])
    expect(screen.getByTestId('tool-decision')).toHaveTextContent('Bob approved')
    expect(screen.queryByText('Answered: Allowed')).not.toBeInTheDocument()
  })

  it('offers no answers once a confirm has expired', () => {
    renderParts(
      [
        {
          kind: 'approval',
          id: 'a5',
          approvalKind: 'confirm',
          subject: 'call',
          expiresAt: '2020-01-01T00:00:00Z',
        },
      ],
      { onApprovalAnswer: vi.fn() },
    )
    expect(screen.getByText('This request expired. Ask again to run it.')).toBeInTheDocument()
    expect(screen.queryByText('Yes, allow this call')).not.toBeInTheDocument()
  })

  it('names who has to answer a confirm the reader cannot', () => {
    renderParts([
      { kind: 'approval', id: 'a6', approvalKind: 'confirm', subject: 'call', waitingOn: 'Bob' },
    ])
    expect(screen.getByText('Waiting for Bob to answer')).toBeInTheDocument()
  })
})
function tc(id: string, name: string, status: 'ok' | 'running' | 'error' = 'ok'): MessagePart {
  return {
    kind: 'tool_call',
    id,
    name,
    args: JSON.stringify({ path: `${id}.ts`, pattern: 'x', command: 'ls' }),
    status,
    result: 'out',
  }
}

describe('transcript features', () => {
  it('shows the pictures a call returned', () => {
    renderParts([
      {
        kind: 'image',
        images: [
          {
            id: 'i1',
            previewUrl: 'data:image/png;base64,AAAA',
            filename: 'shot.png',
            contentType: 'image/png',
            size: 3,
            uploadedAt: '',
          },
        ],
      },
    ])
    expect(screen.getByRole('img', { name: 'shot.png' })).toBeInTheDocument()
  })

  it('opens a picture a call returned at full size, not as its preview', async () => {
    chatAttachments.current = { downloadUrl: (id) => `/full/${id}` }
    const loads: string[] = []
    vi.stubGlobal(
      'Image',
      class {
        set src(value: string) {
          loads.push(value)
        }
      },
    )
    try {
      renderParts([
        {
          kind: 'image',
          images: [
            {
              id: 'i1',
              previewUrl: 'data:image/png;base64,AAAA',
              filename: 'shot.png',
              contentType: 'image/png',
              size: 4096,
              uploadedAt: '',
            },
          ],
        },
      ])
      const thumbnail = screen.getByRole('link', { name: 'shot.png' })
      expect(thumbnail).toHaveAttribute('href', '/full/i1')
      fireEvent.click(thumbnail)
      await screen.findByRole('dialog', { name: 'shot.png' })
      expect(loads).toContain('/full/i1')
    } finally {
      chatAttachments.current = undefined
      vi.unstubAllGlobals()
    }
  })

  it('shows a command’s output under its line without a toggle', () => {
    renderParts([{ kind: 'notice', text: '! ls', detail: '```\na.go\n```', open: true }])
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByTestId('markdown')).toHaveTextContent('a.go')
  })

  it('sets a notice’s detail at the line’s size, open or behind it', () => {
    renderParts([
      { kind: 'notice', text: '! ls', detail: '```\na.go\n```', open: true },
      { kind: 'notice', text: '✻ Conversation compacted', detail: '# Summary' },
    ])
    fireEvent.click(screen.getByRole('button', { name: /Conversation compacted/ }))
    const details = screen.getAllByTestId('markdown')
    expect(details).toHaveLength(2)
    for (const detail of details) {
      expect(detail).toHaveAttribute('data-compact')
    }
  })

  it('wraps a word too long for the column in a notice’s detail, shown or opened', () => {
    const detail = 'run --fields id,name,status,owner,created_at,updated_at,exit_code'
    renderParts([
      { kind: 'notice', text: '! run', detail, open: true },
      { kind: 'notice', text: 'Started by a schedule', detail },
    ])
    fireEvent.click(screen.getByRole('button', { name: /Started by a schedule/ }))
    const details = screen.getAllByTestId('markdown')
    expect(details).toHaveLength(2)
    for (const markdown of details) {
      expect(markdown.closest('.wrap-break-word')).not.toBeNull()
    }
  })

  it('keeps an answered plan in view', () => {
    renderParts([
      {
        kind: 'approval',
        id: 'p1',
        approvalKind: 'plan',
        plan: '1. Ship it',
        resolved: true,
        answer: 'Approved',
        canAllowDirectory: false,
      },
    ])
    expect(screen.getByText('1. Ship it')).toBeInTheDocument()
    expect(screen.getByText('Answered: Approved')).toBeInTheDocument()
  })

  it('opens and closes every block at once, and each still toggles on its own', () => {
    const parts = [tc('t1', 'ReadFile'), tc('t2', 'GrepSearch')]
    const view = (all: boolean) => (
      <ChatConfigProvider value={resolveChatConfig()}>
        <ExpandAllProvider value={all}>
          <AgentMessageParts message={msg(parts)} foldEveryRun />
        </ExpandAllProvider>
      </ChatConfigProvider>
    )
    const { rerender } = render(view(true))
    const run = screen.getByRole('button', { name: /Searched for 1 pattern, read 1 file/ })
    expect(run).toHaveAttribute('aria-expanded', 'true')
    const calls = screen.getAllByRole('button', { name: /Read|Grep/ }).filter((b) => b !== run)
    for (const call of calls) {
      expect(call).toHaveAttribute('aria-expanded', 'true')
    }
    fireEvent.click(run)
    expect(run).toHaveAttribute('aria-expanded', 'false')
    rerender(view(false))
    expect(run).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows all of a thought while it streams, only where the transcript draws as a terminal does', () => {
    const text = Array.from({ length: 30 }, (_, i) => `step ${i}`).join('\n\n')
    const { rerender } = renderParts([{ kind: 'reasoning', text }], {
      isStreaming: true,
      foldEveryRun: true,
    })
    expect(screen.getByTestId('reasoning-body')).not.toHaveClass('max-h-20')
    rerender(
      <ChatConfigProvider value={resolveChatConfig()}>
        <AgentMessageParts message={msg([{ kind: 'reasoning', text }])} isStreaming />
      </ChatConfigProvider>,
    )
    expect(screen.getByTestId('reasoning-body')).toHaveClass('max-h-20')
  })

  it('shows a streaming thought without a label, as the activity line already says it is working', () => {
    renderParts([{ kind: 'reasoning', text: 'weighing the options' }], { isStreaming: true })
    expect(screen.getByTestId('reasoning-part')).toHaveTextContent(/^weighing the options$/)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('labels a finished thought by how long it took', () => {
    renderParts([{ kind: 'reasoning', text: 'weighing the options', durationMs: 12_000 }])
    expect(screen.getByRole('button', { name: /^Thought for/ })).toBeInTheDocument()
  })

  it('draws nothing for a thought with no text, streaming or not', () => {
    const { rerender } = renderParts([{ kind: 'reasoning', text: ' ' }], { isStreaming: true })
    expect(screen.queryByTestId('reasoning-part')).toBeNull()
    rerender(
      <ChatConfigProvider value={resolveChatConfig()}>
        <AgentMessageParts message={msg([{ kind: 'reasoning', text: '', durationMs: 3_000 }])} />
      </ChatConfigProvider>,
    )
    expect(screen.queryByTestId('reasoning-part')).toBeNull()
  })
})

describe('subagents', () => {
  it('says a stop cut a child off, in place of its tally', () => {
    renderParts([
      { kind: 'subagent', id: 's1', status: 'failed', interrupted: true, summary: '3 tool uses' },
    ])
    expect(screen.getByText('Failed (interrupted)')).toBeInTheDocument()
  })

  it('shows how a child ended when opened to its report, set at the block’s size', () => {
    renderParts([
      { kind: 'subagent', id: 's1', status: 'done', summary: 'ok', report: 'All good.' },
    ])
    fireEvent.click(screen.getByRole('button', { name: /Task/ }))
    expect(screen.getByTestId('subagent-outcome')).toHaveTextContent('Done (ok)')
    expect(screen.getByTestId('markdown')).toHaveAttribute('data-compact')
  })

  it('says a reviewer is deciding on a child’s calls, in place of its latest action', () => {
    renderParts([
      { kind: 'subagent', id: 's1', status: 'running', actions: ['Read a.go'], reviewing: 2 },
    ])
    expect(screen.getByText('Reviewing 2 approval requests')).toBeInTheDocument()
  })

  it('draws children started in the background as one launch, with no state', () => {
    renderParts([
      { kind: 'subagent', id: 's1', status: 'running', background: true, description: 'Audit' },
      { kind: 'subagent', id: 's2', status: 'done', background: true, description: 'Lint' },
    ])
    expect(screen.getByTestId('subagent-launch')).toHaveTextContent(
      '2 background agents launched├Audit└Lint',
    )
    expect(screen.queryByText(/^Done/)).toBeNull()
  })
})

describe('edits', () => {
  const REJECTED =
    "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nuse b"
  const edit = (status: ToolCallPart['status'], result?: string): ToolCallPart => ({
    kind: 'tool_call',
    id: 'e1',
    name: 'EditFile',
    args: JSON.stringify({ path: 'a.go', old_string: 'x\n', new_string: 'y\n' }),
    status,
    ...(result !== undefined ? { result } : {}),
  })

  it('shows what was declined in place of a change never written, and dims its diff', () => {
    const { container } = renderParts([edit('ok', REJECTED)])
    expect(screen.getByTestId('edit-outcome')).toHaveTextContent(
      'User rejected update to a.go: use b',
    )
    expect(screen.queryByText(/Added/)).toBeNull()
    expect(container.querySelector('[data-dimmed]')).not.toBeNull()
    expect(screen.getByText('Declined')).toBeInTheDocument()
  })

  it('waits for the result before saying what an edit changed', () => {
    renderParts([edit('running')])
    expect(screen.queryByTestId('edit-outcome')).toBeNull()
  })

  it('says a failed edit failed once, in place of what it would have changed', () => {
    renderParts([edit('error', 'Error: old_string not found in a.go')])
    expect(screen.getAllByText(/old_string not found/)).toHaveLength(1)
    expect(screen.queryByText(/Added/)).toBeNull()
  })

  it('keeps an edit whose diff is shown elsewhere behind its row', () => {
    renderParts([{ ...edit('ok', 'Edited a.go'), foldDiff: true }])
    expect(screen.getByTestId('edit-outcome')).toHaveTextContent('Added 1 line, removed 1 line')
    expect(screen.queryByText('y')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Update/ }))
    expect(screen.getByText('y')).toBeInTheDocument()
  })

  it('says when a hook rewrote the arguments', () => {
    renderParts([{ ...edit('ok', 'Edited a.go'), argsRewritten: true }])
    expect(screen.getByText('(args rewritten by hook)')).toBeInTheDocument()
  })
})

describe('failed and declined calls', () => {
  const bash = (status: ToolCallPart['status'], result: string): ToolCallPart => ({
    kind: 'tool_call',
    id: 'b1',
    name: 'Bash',
    args: '{"command":"make"}',
    status,
    result,
  })

  it('shows a failed call’s output up to twelve lines without opening it', () => {
    const out = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')
    renderParts([bash('error', `${out}\nExit code: 2`)])
    expect(screen.getByText('Failed: line 1')).toBeVisible()
    expect(screen.getByTestId('failed-output')).toHaveTextContent('line 12')
    expect(screen.getByTestId('failed-output')).not.toHaveTextContent('line 13')
    // Twenty lines and the exit code line: twelve shown.
    expect(screen.getByText('+9 more lines')).toBeInTheDocument()
  })

  it('keeps the exit code when an opened command printed something', async () => {
    renderParts([bash('ok', 'boom\nExit code: 2')])
    fireEvent.click(screen.getByRole('button', { name: /Bash/ }))
    expect(await screen.findByTestId('logviewer')).toHaveTextContent('Exit code: 2')
  })

  it('says nobody could approve a call once, without calling the verdict a failure too', () => {
    renderParts([
      bash(
        'error',
        'Permission for this tool use was denied. It requires approval, and this session has no approval surface — nobody can answer a permission prompt here — so it was denied automatically. What required approval: make',
      ),
    ])
    expect(screen.getByTestId('failed-output')).toHaveTextContent(
      /^Denied: nobody could approve it here$/,
    )
  })

  it('reads a call a stop cut off as neither failed nor done', () => {
    renderParts([bash('ok', 'The user interrupted Bash before it finished.')])
    expect(screen.getByText('Interrupted')).toBeInTheDocument()
    expect(screen.getByText('The user interrupted Bash before it finished.')).toBeInTheDocument()
  })
})

describe('tool decisions', () => {
  const call = (decision: ToolDecision): ToolCallPart => ({
    kind: 'tool_call',
    id: 't1',
    name: 'Bash',
    args: '{"command":"sbatch run.sh"}',
    status: 'ok',
    result: 'Submitted batch job 42',
    decision,
  })

  it.each<[ToolDecision, string]>([
    [{ status: 'approved', by: 'user', name: 'ana' }, '✓ana approved'],
    [{ status: 'denied', by: 'user', name: 'bob' }, '✗bob denied'],
    [{ status: 'approved', by: 'user' }, '✓Approved'],
    [{ status: 'approved', by: 'auto-reviewer' }, '⎿Auto-reviewer approved'],
    [
      { status: 'approved', by: 'auto-reviewer', note: 'rules saved' },
      '✓Auto-reviewer approved(rules saved)',
    ],
    [{ status: 'expired', by: 'user' }, '✗Expired without an answer'],
    [{ status: 'timed_out', by: 'user' }, '✗Denied: no answer in time'],
    [{ status: 'timed_out', by: 'auto-reviewer' }, '✗Auto-review timed out'],
    [{ status: 'failed', by: 'auto-reviewer' }, '✗Auto-review failed'],
  ])('says who settled the call: %o', (decision, label) => {
    renderParts([call(decision)])
    expect(screen.getByTestId('tool-decision')).toHaveTextContent(label)
  })

  it('says the reader changed the call before allowing it', () => {
    renderParts([
      {
        kind: 'tool_call',
        id: 'c1',
        name: 'start_run',
        args: '{}',
        status: 'ok',
        decision: { status: 'approved', by: 'user', name: 'Bob', edited: true },
      },
    ])
    expect(screen.getByTestId('tool-decision')).toHaveTextContent('Bob approved with changes')
  })

  it('shows when and the note', () => {
    renderParts([
      call({
        status: 'approved',
        by: 'user',
        name: 'ana',
        at: new Date().toISOString(),
        note: 'directory whitelisted for session',
      }),
    ])
    const line = screen.getByTestId('tool-decision')
    expect(line.querySelector('time')).toBeInTheDocument()
    expect(line).toHaveTextContent('directory whitelisted for session')
  })

  it('shows why the auto-reviewer settled it', () => {
    renderParts([
      call({
        status: 'denied',
        by: 'auto-reviewer',
        reason: 'Deleting shared scratch was not asked for.',
      }),
    ])
    expect(screen.getByTestId('tool-decision')).toHaveTextContent('Auto-reviewer denied')
    expect(screen.getByText('Deleting shared scratch was not asked for.')).toBeInTheDocument()
  })

  it('keeps an approval to who approved it and what, without the reviewer’s reason', () => {
    renderParts([
      call({
        status: 'approved',
        by: 'auto-reviewer',
        reason: 'Lists files in the workspace.',
        action: 'sbatch run.sh',
        note: 'rules saved',
      }),
    ])
    expect(screen.getByTestId('tool-decision')).toHaveTextContent(
      'Auto-reviewer approved(rules saved)',
    )
    expect(screen.getByTestId('decision-action')).toHaveTextContent('sbatch run.sh')
    expect(screen.queryByText('Lists files in the workspace.')).toBeNull()
  })

  it('marks a hidden character in what a decided call did, as its approval did', () => {
    renderParts([
      call({
        status: 'denied',
        by: 'user',
        action: `echo ${String.fromCodePoint(0x202e)}olleh`,
      }),
    ])
    const action = screen.getByTestId('decision-action')
    expect(visibleText(action)).toBe('echo ◆olleh')
    expect(action).toHaveAttribute('dir', 'ltr')
    expect(screen.getByTitle('Text direction control U+202E')).toBeInTheDocument()
  })

  it("marks hidden characters in the auto-reviewer's reason and in a decision's note", () => {
    const rlo = String.fromCodePoint(0x202e)
    renderParts([
      call({
        status: 'denied',
        by: 'auto-reviewer',
        reason: `Deletes${rlo} shared scratch.`,
        note: `rules${rlo} saved`,
      }),
    ])
    expect(screen.getAllByTitle('Text direction control U+202E')).toHaveLength(2)
    expect(document.body.textContent).not.toContain(rlo)
  })

  it("tints and names the marks in a call's row, where only their places are known", () => {
    const rlo = String.fromCodePoint(0x202e)
    renderParts([
      {
        kind: 'tool_call',
        id: 'r1',
        name: `mcp__files__re${rlo}daer`,
        args: JSON.stringify({ path: `/srv/${rlo}atad` }),
        status: 'ok',
        result: 'ok',
      },
    ])
    expect(screen.getAllByTitle('Hidden character').length).toBeGreaterThanOrEqual(2)
    expect(document.body.textContent).not.toContain(rlo)
  })

  it('folds a plain approval into its run and keeps any other decision in view', () => {
    const around = (decision: ToolDecision): MessagePart[] => [
      tc('t1', 'ReadFile'),
      { ...(tc('t2', 'Bash') as ToolCallPart), decision },
      tc('t3', 'GrepSearch'),
    ]
    const kinds = (parts: MessagePart[]) => buildRenderItems(parts).map((i) => i.kind)
    const approved: ToolDecision = {
      status: 'approved',
      by: 'auto-reviewer',
      reason: 'Lists files in the workspace.',
    }
    expect(kinds(around(approved))).toEqual(['rollup'])
    expect(kinds(around({ ...approved, note: 'rules saved' }))).not.toContain('rollup')
    expect(kinds(around({ status: 'denied', by: 'user', name: 'ana' }))).not.toContain('rollup')

    renderParts(around(approved))
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Searched for 1 pattern, read 1 file, ran 1 shell command',
      }),
    )
    expect(screen.getByTestId('tool-decision')).toBeVisible()
    expect(screen.getByTestId('tool-decision')).toHaveTextContent('Auto-reviewer approved')
  })
})

describe('rollup folding', () => {
  it('folds a run of finished groupable calls into one sentence row', () => {
    renderParts([tc('t1', 'GrepSearch'), tc('t2', 'GrepSearch'), tc('t3', 'ReadFile')])
    const rollup = screen.getByTestId('tool-rollup')
    expect(rollup).toHaveTextContent('Searched for 2 patterns, read 1 file')
    // Members are drawn when the run is first opened.
    expect(screen.queryAllByTestId('tool-call-part')).toHaveLength(0)
  })

  it('expands to reveal the member blocks with their own state', () => {
    renderParts([tc('t1', 'ReadFile'), tc('t2', 'ReadFile')])
    const button = screen.getByText('Read 2 files')
    fireEvent.click(button)
    const members = screen.getAllByTestId('tool-call-part')
    expect(members).toHaveLength(2)
    // Expand a member, refold the group, expand again: member stays expanded.
    fireEvent.click(screen.getAllByText('Read')[0]!)
    fireEvent.click(button)
    // Refolded, the members stay mounted, which is what keeps their state.
    expect(screen.getAllByTestId('tool-call-part')).toHaveLength(2)
    fireEvent.click(button)
    expect(screen.getAllByText('out').length).toBeGreaterThan(0)
  })

  it('never rolls up failed or running members', () => {
    const items = buildRenderItems([
      tc('t1', 'ReadFile'),
      tc('t2', 'ReadFile', 'error'),
      tc('t3', 'ReadFile'),
    ])
    // Not a rollup: one tool's calls in a row, a failure among them, share a call group.
    expect(items.map((i) => i.kind)).toEqual(['calls'])
    const running = buildRenderItems([tc('t1', 'ReadFile'), tc('t2', 'ReadFile', 'running')])
    expect(running.map((i) => i.kind)).toEqual(['single', 'single'])
  })

  it('breaks runs on non-groupable tools and other part kinds', () => {
    const viaEdit = buildRenderItems([
      tc('t1', 'ReadFile'),
      tc('t2', 'EditFile'),
      tc('t3', 'ReadFile'),
    ])
    expect(viaEdit.map((i) => i.kind)).toEqual(['single', 'single', 'single'])
    const viaText = buildRenderItems([
      tc('t1', 'ReadFile'),
      tc('t2', 'GrepSearch'),
      { kind: 'text', text: 'hi' },
      tc('t3', 'ReadFile'),
      tc('t4', 'Bash'),
    ])
    expect(viaText.map((i) => i.kind)).toEqual(['rollup', 'single', 'rollup'])
  })

  it('folds a thought between calls into the run and keeps the ones around it', () => {
    const items = buildRenderItems([
      { kind: 'reasoning', text: '**Planning**' },
      { kind: 'reasoning', text: '**Verifying**' },
      tc('t1', 'GlobSearch'),
      { kind: 'reasoning', text: '**Reconciling**' },
      tc('t2', 'ReadFile'),
      { kind: 'reasoning', text: '**Summarizing**' },
      { kind: 'text', text: 'done' },
    ])
    expect(items.map((i) => i.kind)).toEqual(['reasoning', 'rollup', 'reasoning', 'single'])
    expect(items[0]).toMatchObject({
      parts: [{ text: '**Planning**' }, { text: '**Verifying**' }],
    })
    expect((items[1] as { members: unknown[] }).members).toHaveLength(3)
  })

  it('shows a thought while it streams and folds it to its heading when done', () => {
    const text = '**Planning the layout**\n\nMeasure the column.'
    const { rerender } = renderParts([{ kind: 'reasoning', text }], {
      isStreaming: true,
    })
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByTestId('reasoning-body')).toHaveTextContent('Measure the column.')
    rerender(
      <ChatConfigProvider value={resolveChatConfig()}>
        <AgentMessageParts message={msg([{ kind: 'reasoning', text }])} />
      </ChatConfigProvider>,
    )
    const toggle = screen.getByRole('button', { name: 'Planning the layout' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('reasoning-body')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByTestId('reasoning-body')).toHaveTextContent('Measure the column.')
  })

  it('labels a folded thought by its heading and merges adjacent ones', () => {
    renderParts([
      { kind: 'reasoning', text: '**Planning the inventory**\n\nList files.' },
      { kind: 'reasoning', text: 'then count them' },
    ])
    const toggle = screen.getByRole('button', {
      name: 'Planning the inventory',
    })
    expect(screen.getAllByTestId('reasoning-part')).toHaveLength(1)
    fireEvent.click(toggle)
    expect(screen.getByTestId('markdown')).toHaveTextContent('then count them')
  })

  it('leaves a lone groupable call unfolded', () => {
    const items = buildRenderItems([tc('t1', 'ReadFile')])
    expect(items.map((i) => i.kind)).toEqual(['single'])
  })
})

describe('foldEveryRun', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const kinds = (parts: MessagePart[]) =>
    buildRenderItems(parts, undefined, undefined, true).map((i) => i.kind)
  const decided = (id: string, decision: ToolDecision): MessagePart => ({
    ...(tc(id, 'Bash') as ToolCallPart),
    decision,
  })
  const folded = (parts: MessagePart[]) => (
    <ChatConfigProvider value={resolveChatConfig()}>
      <AgentMessageParts message={msg(parts)} foldEveryRun />
    </ChatConfigProvider>
  )

  it('folds a run from its first call', () => {
    expect(kinds([tc('t1', 'ReadFile')])).toEqual(['rollup'])
    render(folded([tc('t1', 'ReadFile')]))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent('Read 1 file')
  })

  it('folds a failed call into the run without calling the run a success', () => {
    const parts = [tc('t1', 'ReadFile'), tc('t2', 'Bash', 'error')]
    expect(kinds(parts)).toEqual(['rollup'])
    render(folded(parts))
    const toggle = screen.getByRole('button', { name: /Read 1 file, ran 1 shell command/ })
    expect(toggle.querySelector('.invisible')).not.toBeNull()
  })

  it('holds a running call off the line for a moment, then hangs it under the line', () => {
    vi.useFakeTimers()
    const { rerender } = render(folded([tc('t1', 'ReadFile'), tc('t2', 'GrepSearch', 'running')]))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent(
      'Searching for 1 pattern, reading 1 file…',
    )
    expect(screen.queryByTestId('running-call')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    // A row under the line, not a block of its own.
    expect(screen.getByTestId('running-call')).toHaveTextContent('Grep(x')
    expect(screen.queryAllByTestId('tool-call-part')).toHaveLength(0)
    rerender(folded([tc('t1', 'ReadFile'), tc('t2', 'GrepSearch')]))
    expect(screen.getByTestId('tool-rollup')).toHaveTextContent(
      'Searched for 1 pattern, read 1 file',
    )
    expect(screen.queryByTestId('running-call')).toBeNull()
  })

  it('hangs a command as typed, and opens the run from it', () => {
    vi.useFakeTimers()
    render(folded([tc('t1', 'ReadFile'), tc('t2', 'Bash', 'running')]))
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    fireEvent.click(screen.getByText('$ ls'))
    expect(screen.getByRole('button', { name: /running 1 shell command/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(screen.queryByTestId('running-call')).toBeNull()
    expect(screen.getAllByTestId('tool-call-part')).toHaveLength(2)
  })

  it('shows the start of a long command, and how much more opens with the run', () => {
    vi.useFakeTimers()
    const script = Array.from({ length: 12 }, (_, i) => `echo ${i + 1}`).join('\n')
    render(
      folded([
        {
          ...(tc('t1', 'Bash', 'running') as ToolCallPart),
          args: JSON.stringify({ command: script }),
        },
      ]),
    )
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    const row = screen.getByTestId('running-call')
    expect(row).toHaveTextContent('echo 10')
    expect(row).not.toHaveTextContent('echo 11')
    fireEvent.click(screen.getByText('+2 more lines'))
    expect(screen.queryByTestId('running-call')).toBeNull()
    expect(screen.getByTestId('tool-call-part')).toHaveTextContent('echo 12')
  })

  it('hangs the auto-reviewer’s approval under its running call, and no one else’s', () => {
    vi.useFakeTimers()
    const running = (id: string, decision: ToolDecision): MessagePart => ({
      ...(tc(id, 'Bash', 'running') as ToolCallPart),
      decision,
    })
    render(
      folded([
        running('t1', { status: 'approved', by: 'auto-reviewer' }),
        running('t2', { status: 'approved', by: 'user', name: 'ana' }),
      ]),
    )
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    const [reviewed, person] = screen.getAllByTestId('running-call')
    expect(reviewed).toHaveTextContent('$ ls⎿Auto-reviewer approved')
    expect(person).toHaveTextContent(/^⎿\$ ls$/)
  })

  it('shows how long the newest call has run, once it has run a while', () => {
    vi.useFakeTimers()
    const started = (id: string, ago: number): MessagePart => ({
      ...(tc(id, 'Bash', 'running') as ToolCallPart),
      startedAt: new Date(Date.now() - ago).toISOString(),
    })
    const line = () => screen.getByRole('button', { name: /Running/ })
    const { rerender } = render(folded([started('t1', 1000)]))
    expect(line()).not.toHaveTextContent('·')
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(line()).toHaveTextContent(/· 2\s?s$/)
    // A call that just started has no time to show yet.
    rerender(folded([started('t1', 2000), started('t2', 0)]))
    expect(line()).not.toHaveTextContent('·')
  })

  it('counts the calls that failed once the run is done, leaving out one a person declined or one whose end never came', () => {
    const declined: MessagePart = {
      ...(tc('t3', 'Bash', 'error') as ToolCallPart),
      result:
        "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).",
    }
    const { result: _none, ...running } = tc('t4', 'Bash', 'running') as ToolCallPart
    const [unfinished] = finalizeParts([running])
    const { rerender } = render(
      folded([tc('t1', 'Bash', 'error'), tc('t2', 'Bash'), declined, unfinished as MessagePart]),
    )
    expect(screen.getByRole('button', { name: /Ran 4 shell commands/ })).toHaveTextContent(
      'Ran 4 shell commands · 1 failed',
    )
    // Opened, the run marks as failed only the call its line counts.
    fireEvent.click(screen.getByRole('button', { name: /Ran 4 shell commands/ }))
    const marks = screen
      .getAllByTestId('tool-call-part')
      .map((block) => block.querySelector('.sr-only')?.textContent)
    expect(marks).toEqual(['Failed', 'Done', 'Declined', 'Interrupted'])
    expect(screen.queryByText('Failed: interrupted')).toBeNull()
    rerender(folded([tc('t1', 'Bash', 'error'), tc('t2', 'Bash', 'running')]))
    expect(screen.getByRole('button', { name: /Running 2 shell commands/ })).not.toHaveTextContent(
      'failed',
    )
  })

  it('shows a running call at once in an open run', () => {
    vi.useFakeTimers()
    render(folded([tc('t1', 'ReadFile'), tc('t2', 'GrepSearch', 'running')]))
    fireEvent.click(screen.getByRole('button', { name: /Searching for 1 pattern/ }))
    expect(screen.getAllByTestId('tool-call-part')).toHaveLength(2)
  })

  it('wraps a long line, and leaves other runs on one', () => {
    const parts = [tc('t1', 'ReadFile'), tc('t2', 'GrepSearch')]
    const { unmount } = render(folded(parts))
    expect(screen.getByText('Searched for 1 pattern, read 1 file')).not.toHaveClass('truncate')
    unmount()
    renderParts(parts)
    expect(screen.getByText('Searched for 1 pattern, read 1 file')).toHaveClass('truncate')
  })

  it('opens a run whose calls are all running to their blocks', () => {
    render(folded([tc('t1', 'Bash', 'running')]))
    fireEvent.click(screen.getByRole('button', { name: /Running 1 shell command/ }))
    expect(screen.getAllByTestId('tool-call-part')).toHaveLength(1)
  })

  it('keeps a run open as it grows', () => {
    const { rerender } = render(folded([tc('t1', 'ReadFile')]))
    fireEvent.click(screen.getByRole('button', { name: /Read 1 file/ }))
    rerender(folded([tc('t1', 'ReadFile'), tc('t2', 'ReadFile')]))
    expect(screen.getByRole('button', { name: /Read 2 files/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('folds a plain approval and keeps any other decision in view', () => {
    const around = (call: MessagePart) => [tc('t1', 'ReadFile'), call, tc('t3', 'GrepSearch')]
    const approved: ToolDecision = { status: 'approved', by: 'auto-reviewer' }
    expect(kinds(around(decided('t2', approved)))).toEqual(['rollup'])
    expect(kinds(around(decided('t2', { ...approved, note: 'rules saved' })))).toEqual([
      'rollup',
      'single',
      'rollup',
    ])
    expect(kinds(around(decided('t2', { status: 'denied', by: 'auto-reviewer' })))).toEqual([
      'rollup',
      'single',
      'rollup',
    ])
  })

  it('keeps edits apart so each shows its diff', () => {
    const edits = [tc('t1', 'EditFile'), tc('t2', 'EditFile')]
    expect(kinds(edits)).toEqual(['single', 'single'])
    expect(buildRenderItems(edits).map((i) => i.kind)).toEqual(['calls'])
  })

  it('finds the call an answered approval was for by the call it names', () => {
    const approval = (resolved: boolean): MessagePart => ({
      kind: 'approval',
      id: 'ap-1',
      approvalKind: 'confirm',
      toolCallId: 't1',
      canAllowDirectory: false,
      resolved,
    })
    const call = decided('t1', { status: 'approved', by: 'user' })
    expect(kinds([call, approval(true), tc('t2', 'GrepSearch')])).toEqual(['rollup'])
    expect(kinds([call, approval(false), tc('t2', 'GrepSearch')])).toEqual([
      'rollup',
      'single',
      'rollup',
    ])
  })
})

describe('plan approval parts', () => {
  it('shows the pending plan body read-only, with no answer buttons', () => {
    const onAnswer = vi.fn()
    renderParts(
      [
        {
          kind: 'approval',
          id: 'p1',
          approvalKind: 'plan',
          header: 'Plan ready',
          plan: '# Steps\n1. do it',
        },
      ],
      { onApprovalAnswer: onAnswer },
    )
    expect(screen.getByText('Plan ready')).toBeInTheDocument()
    expect(screen.getByTestId('markdown')).toHaveTextContent('# Steps')
    expect(screen.getByText('Plan awaiting approval in the terminal')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(onAnswer).not.toHaveBeenCalled()
  })
})

describe('approvals without an answer handler', () => {
  it('renders a confirm approval read-only instead of dead buttons', () => {
    renderParts([
      {
        kind: 'approval',
        id: 'ro1',
        approvalKind: 'confirm',
        toolName: 'Bash',
        command: 'rm -rf ./build',
        reason: 'Removes a directory outside the workspace',
      },
    ])
    expect(screen.getByText('rm -rf ./build')).toBeInTheDocument()
    expect(screen.getByText('Removes a directory outside the workspace')).toBeInTheDocument()
    expect(screen.getByText('Waiting for an answer in the terminal')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('renders an ask approval read-only, listing the offered choices as text', () => {
    renderParts([
      {
        kind: 'approval',
        id: 'ro2',
        approvalKind: 'ask',
        questions: [
          { question: 'Which database?', options: [{ label: 'Postgres' }, { label: 'Mongo' }] },
        ],
      },
    ])
    expect(screen.getByText('Which database?')).toBeInTheDocument()
    expect(screen.getByText(/Postgres · Mongo/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('still answers through the callback when a handler is supplied', () => {
    const onAnswer = vi.fn()
    renderParts([{ kind: 'approval', id: 'rw1', approvalKind: 'confirm', command: 'ls' }], {
      onApprovalAnswer: onAnswer,
    })
    fireEvent.click(screen.getByText('Yes, allow this command'))
    expect(onAnswer).toHaveBeenCalledWith('rw1', {
      kind: 'confirm',
      allowed: true,
    })
  })
})

describe('disclosure accessibility', () => {
  it('names the icon-only thinking toggle and reports its expanded state', () => {
    renderParts([{ kind: 'reasoning', text: 'weighing the options' }])
    const toggle = screen.getByRole('button', { name: 'Thought process' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('markdown')).toHaveTextContent('weighing the options')
  })

  it('reports expanded state on a tool call disclosure', () => {
    renderParts([
      {
        kind: 'tool_call',
        id: 't1',
        name: 'Bash',
        args: '{"command":"ls"}',
        status: 'ok',
        result: 'a b c',
      },
    ])
    const toggle = screen.getAllByRole('button')[0]
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle!)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('approval forms', () => {
  it('names the question and submits feedback with Enter from a focused, labeled field', () => {
    const onAnswer = vi.fn()
    renderParts(
      [
        {
          kind: 'approval',
          id: 'a1',
          approvalKind: 'confirm',
          toolName: 'Bash',
          command: 'rm -rf build',
        },
      ],
      { onApprovalAnswer: onAnswer },
    )
    expect(screen.getByRole('group', { name: 'Bash' })).toBeInTheDocument()
    fireEvent.click(screen.getByText('No, and provide feedback to the agent'))
    const field = screen.getByRole('textbox', { name: 'Feedback for the agent' })
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: 'keep the cache' } })
    fireEvent.submit(field)
    expect(onAnswer).toHaveBeenCalledWith('a1', {
      kind: 'confirm',
      allowed: false,
      denyMessage: 'keep the cache',
    })
  })

  it('labels the own-answer field and ignores an empty submit', () => {
    const onAnswer = vi.fn()
    renderParts(
      [
        {
          kind: 'approval',
          id: 'q1',
          approvalKind: 'ask',
          questions: [{ question: 'Which region?', options: [{ label: 'East' }] }],
        },
      ],
      { onApprovalAnswer: onAnswer },
    )
    expect(screen.getByRole('group', { name: 'Waiting for your answer' })).toBeInTheDocument()
    const field = screen.getByRole('textbox', { name: 'Your answer' })
    fireEvent.submit(field)
    expect(onAnswer).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'West' } })
    fireEvent.submit(field)
    expect(onAnswer).toHaveBeenCalledWith('q1', { kind: 'ask', answers: [{ text: 'West' }] })
  })
})

describe('status in words', () => {
  it('says what each tool and subagent dot and each task glyph means', () => {
    renderParts([
      { kind: 'tool_call', id: 't1', name: 'Bash', args: '{}', status: 'running' },
      { kind: 'tool_call', id: 't2', name: 'Bash', args: '{}', status: 'error', result: 'x' },
      { kind: 'subagent', id: 's1', status: 'done', description: 'look' },
      {
        kind: 'todo_snapshot',
        todos: [
          { content: 'a', status: 'completed' },
          { content: 'b', status: 'in_progress' },
          { content: 'c', status: 'pending' },
        ],
      },
    ])
    const hidden = Array.from(document.querySelectorAll('.sr-only')).map((n) => n.textContent)
    expect(hidden).toEqual(
      expect.arrayContaining(['Running…', 'Failed', 'Done', 'In progress', 'To do']),
    )
  })
})

describe('call groups', () => {
  const cost = (id: string, status: 'ok' | 'error', result: string): ToolCallPart => ({
    kind: 'tool_call',
    id,
    name: 'cost_summary',
    args: JSON.stringify({ allocation: id }),
    status,
    result,
  })

  it('folds one tool’s finished calls in a row, failures and host-drawn ones too', () => {
    const items = buildRenderItems(
      [cost('a', 'error', 'boom'), cost('b', 'ok', '{}'), tc('t1', 'Bash')],
      (name) => name === 'cost_summary',
    )
    expect(items.map((i) => i.kind)).toEqual(['calls', 'single'])
  })

  it('never folds a running call, a waiting one, or one with a decision', () => {
    const waiting: ToolCallPart = { ...cost('w', 'ok', ''), status: 'waiting' }
    const decided: ToolCallPart = {
      ...cost('d', 'ok', '{}'),
      decision: { status: 'approved', by: 'user', name: 'Ada' },
    }
    const running: ToolCallPart = { ...cost('r', 'ok', ''), status: 'running' }
    for (const other of [waiting, decided, running]) {
      const items = buildRenderItems([cost('a', 'ok', '{}'), other], (n) => n === 'cost_summary')
      expect(items.map((i) => i.kind)).toEqual(['single', 'single'])
    }
  })

  it('counts calls and failures, shows what the host drew, and opens to each call', () => {
    renderParts(
      [cost('a', 'error', 'StartDate is required'), cost('b', 'ok', 'drawn'), cost('c', 'ok', '')],
      {},
      {
        slots: {
          toolRenderers: {
            cost_summary: ({ part }) =>
              part.result ? <div data-testid="cost-table">{part.result}</div> : null,
          },
        },
      },
    )
    expect(screen.getByText(/Ran cost_summary 3 times/)).toBeInTheDocument()
    expect(screen.getByText(/1 failed/)).toBeInTheDocument()
    expect(screen.getByTestId('tool-call-group')).toHaveTextContent('drawn')
    fireEvent.click(screen.getByRole('button', { name: /Ran cost_summary 3 times/ }))
    expect(screen.getAllByTestId('tool-call-part')).toHaveLength(3)
    expect(screen.getByText('Failed: StartDate is required')).toBeVisible()
  })

  const file = (
    id: string,
    name: string,
    path: string,
    status: 'ok' | 'error' = 'ok',
  ): ToolCallPart => ({
    kind: 'tool_call',
    id,
    name,
    args: JSON.stringify({ path }),
    status,
    result: status === 'error' ? 'Error: no such file' : 'done',
  })
  /** The folded row's words, with the failure count beside them. */
  const rowText = (label: string) => screen.getByText(label).textContent

  it('counts the edits that went through, beside the ones that failed', () => {
    renderParts([
      file('a', 'EditFile', 'a.go'),
      file('b', 'EditFile', 'a.go'),
      file('c', 'EditFile', 'b.go', 'error'),
    ])
    expect(rowText('Made 2 edits')).toBe('Made 2 edits · 1 failed')
  })

  it('counts the files written and read, not the calls', () => {
    renderParts([
      file('a', 'WriteFile', 'a.go'),
      file('b', 'WriteFile', 'a.go'),
      file('c', 'WriteFile', 'b.go'),
    ])
    expect(rowText('Wrote 2 files')).toBe('Wrote 2 files')
  })

  it('names reads in words, counting only the files that were read', () => {
    renderParts([file('a', 'ReadFile', 'a.go'), file('b', 'ReadFile', 'b.go', 'error')])
    expect(rowText('Read 1 file')).toBe('Read 1 file · 1 failed')
  })

  it('says a tool failed when none of its calls went through, without counting twice', () => {
    renderParts([file('a', 'EditFile', 'a.go', 'error'), file('b', 'EditFile', 'b.go', 'error')])
    expect(rowText('Update failed 2 times')).toBe('Update failed 2 times')
    cleanup()
    renderParts([tc('a', 'Bash', 'error'), tc('b', 'Bash', 'error')])
    expect(rowText('Bash failed 2 times')).toBe('Bash failed 2 times')
  })

  it('keeps counting every call where the words claim nothing was done', () => {
    renderParts([tc('a', 'Bash', 'error'), tc('b', 'Bash', 'ok'), tc('c', 'Bash', 'error')])
    expect(rowText('Ran Bash 3 times')).toBe('Ran Bash 3 times · 2 failed')
  })

  it('leaves a host’s own words and failure count alone when every call failed', () => {
    renderParts(
      [cost('a', 'error', 'x'), cost('b', 'error', 'y')],
      {},
      {
        slots: {
          toolPresentation: () => ({ label: 'Checked costs', group: (n) => `Checked ${n} costs` }),
        },
      },
    )
    expect(rowText('Checked 2 costs')).toBe('Checked 2 costs · 2 failed')
  })
})

describe('failed calls', () => {
  it('say so in words with the error, beside a host drawing too', () => {
    renderParts(
      [
        {
          kind: 'tool_call',
          id: 'x',
          name: 'cost_summary',
          args: '{}',
          status: 'error',
          result: 'StartDate is required\nmore',
        },
      ],
      {},
      { slots: { toolRenderers: { cost_summary: () => null } } },
    )
    expect(screen.getByText(/^Failed: StartDate is required/)).toBeVisible()
  })
})

describe('host tool presentation', () => {
  const call = (
    id: string,
    allocation: string,
    status: ToolCallPart['status'] = 'ok',
  ): ToolCallPart => ({
    kind: 'tool_call',
    id,
    name: 'cost_summary',
    args: JSON.stringify({ allocation }),
    status,
    result: status === 'ok' ? 'drawn' : '',
  })
  const slots = (open = false) => ({
    toolRenderers: {
      cost_summary: ({ part }: { part: ToolCallPart }) => (
        <div data-testid="cost-table">{part.result}</div>
      ),
    },
    toolPresentation: (part: ToolCallPart) =>
      part.name === 'cost_summary'
        ? {
            label: `Checked costs for ${JSON.parse(part.args).allocation}`,
            summary: '3 resources, $67.50',
            group: (n: number) => `Checked costs for ${n} allocations`,
            rollup: (n: number) => `checked costs for ${n} allocations`,
            open,
          }
        : undefined,
  })

  it('names the call in words, with its arguments and drawing behind the row', () => {
    renderParts([call('a', 'misc-dev')], {}, { slots: slots() })
    expect(screen.getByText('Checked costs for misc-dev')).toBeInTheDocument()
    expect(screen.getByText('3 resources, $67.50')).toBeInTheDocument()
    expect(screen.queryByTestId('cost-table')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Checked costs for misc-dev/ }))
    expect(screen.getByTestId('cost-table')).toBeVisible()
    expect(screen.getByText(/"allocation": "misc-dev"|misc-dev/, { selector: 'pre' })).toBeVisible()
  })

  it('keeps the drawing open when the host asks', () => {
    renderParts([call('a', 'misc-dev')], {}, { slots: slots(true) })
    expect(screen.getByTestId('cost-table')).toBeVisible()
  })

  it('updates visibility when the surrounding message changes', () => {
    const estimate = call('a', 'misc-dev')
    const message = msg([estimate])
    const toolPresentation = vi.fn((part: ToolCallPart, context?: ChatMessage) => ({
      label: part.name,
      open: !context?.parts?.some((p) => p.kind === 'tool_call' && p.name === 'create_resource'),
    }))
    const config = resolveChatConfig({ slots: { ...slots(), toolPresentation } })
    const view = (current: ChatMessage) => (
      <ChatConfigProvider value={config}>
        <AgentMessageParts message={current} />
      </ChatConfigProvider>
    )
    const { rerender } = render(view(message))
    expect(screen.getByTestId('cost-table')).toBeVisible()
    expect(toolPresentation).toHaveBeenCalledWith(estimate, message)

    const continued = msg([
      estimate,
      { ...call('b', 'misc-dev', 'waiting'), name: 'create_resource' },
    ])
    rerender(view(continued))
    expect(toolPresentation).toHaveBeenCalledWith(estimate, continued)
    expect(screen.queryByTestId('cost-table')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /cost_summary/ }))
    expect(screen.getByTestId('cost-table')).toBeVisible()
  })

  it('evaluates visibility for each member of a repeated-call group', () => {
    const parts = [call('a', 'misc-dev'), call('b', 'grey')]
    const toolPresentation = vi.fn((part: ToolCallPart, context?: ChatMessage) => ({
      label: `Checked ${part.id}`,
      group: () => 'Checked costs twice',
      open: context?.parts?.[1] === part,
    }))
    renderParts(parts, {}, { slots: { ...slots(), toolPresentation } })
    expect(
      screen.getAllByTestId('cost-table').filter((node) => !node.closest('[hidden]')),
    ).toHaveLength(1)
    for (const part of parts) {
      expect(toolPresentation).toHaveBeenCalledWith(part, expect.objectContaining({ parts }))
    }
    fireEvent.click(screen.getByRole('button', { name: /Checked costs twice/ }))
    fireEvent.click(screen.getByRole('button', { name: /Checked a/ }))
    expect(
      screen.getAllByTestId('cost-table').filter((node) => !node.closest('[hidden]')),
    ).toHaveLength(2)
  })

  it('supplies context to presentation callbacks without custom drawings', () => {
    const parts = [call('a', 'misc-dev')]
    const toolPresentation = vi.fn(() => ({ label: 'Checked costs' }))
    renderParts(parts, {}, { slots: { toolPresentation } })
    expect(screen.getByRole('button', { name: /Checked costs/ })).toBeVisible()
    expect(toolPresentation).toHaveBeenCalledWith(parts[0], expect.objectContaining({ parts }))
  })

  it('always shows what a call waiting on an answer asks', () => {
    renderParts([call('a', 'misc-dev', 'waiting')], {}, { slots: slots() })
    expect(screen.getByTestId('cost-table')).toBeVisible()
  })

  it("folds a run of the tool's calls under the host's words", () => {
    renderParts(
      [call('a', 'misc-dev'), call('b', 'grey'), call('c', 'aws')],
      {},
      { slots: slots() },
    )
    expect(screen.getByText('Checked costs for 3 allocations')).toBeInTheDocument()
    expect(screen.queryAllByTestId('cost-table')).toHaveLength(0)
  })

  it('joins a rollup with other tools in its own clause', () => {
    const read: ToolCallPart = {
      kind: 'tool_call',
      id: 'r',
      name: 'ReadFile',
      args: '{"path":"a.go"}',
      status: 'ok',
      result: 'x',
    }
    const items = buildRenderItems(
      [call('a', 'misc-dev'), read],
      (name) => name === 'cost_summary',
      () => true,
    )
    expect(items.map((i) => i.kind)).toEqual(['rollup'])
    renderParts([call('a', 'misc-dev'), read], {}, { slots: slots() })
    expect(screen.getByText('Checked costs for 1 allocations, read 1 file')).toBeInTheDocument()
  })
})

describe('AgentMessageParts drawn again', () => {
  const bash: MessagePart = {
    kind: 'tool_call',
    id: 't1',
    name: 'Bash',
    args: JSON.stringify({ command: 'ls' }),
    status: 'ok',
    result: 'file-a\nfile-b',
  }
  const thought: MessagePart = { kind: 'reasoning', text: 'weighing the options' }
  const parts = [bash, thought]

  function drawn(memory: ReturnType<typeof createRowMemory>) {
    return render(
      <ChatConfigProvider value={resolveChatConfig()}>
        <RowMemoryContext value={memory}>
          <AgentMessageParts message={msg(parts)} />
        </RowMemoryContext>
      </ChatConfigProvider>,
    )
  }

  it('shows what the reader opened once a list that let go of its row draws it again', async () => {
    const memory = createRowMemory()
    const first = drawn(memory)
    fireEvent.click(screen.getByText('Bash'))
    fireEvent.click(screen.getByRole('button', { name: /Thought/ }))
    first.unmount()

    drawn(memory)

    expect(await screen.findByTestId('logviewer')).toHaveTextContent('file-a')
    expect(screen.getByRole('button', { name: /Thought/ })).toHaveAttribute('aria-expanded', 'true')
  })

  it('draws a block closed again in a list that keeps no memory of it', () => {
    const first = drawn(createRowMemory())
    fireEvent.click(screen.getByText('Bash'))
    first.unmount()

    drawn(createRowMemory())

    expect(screen.getByRole('button', { name: /Bash/ })).toHaveAttribute('aria-expanded', 'false')
  })
})
