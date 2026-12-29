// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeAll } from 'vitest'
import { ChatConfigProvider, resolveChatConfig } from '../../core/config'
import type { MessagePart, ToolCallPart } from '../../types'
import AgentMessageParts, { preloadApprovalBlock } from './AgentMessageParts'

// The block an approval draws in loads on demand; loaded once here, it draws at once from then on.
beforeAll(() => preloadApprovalBlock())

// jsdom loads no Tailwind: the position utilities as Tailwind writes them.
const utilities = document.createElement('style')
utilities.textContent = '.relative { position: relative } .sr-only { position: absolute }'
document.head.append(utilities)

/** The box an absolutely positioned element is placed and scrolled by: its nearest positioned ancestor. */
function containingBlock(el: Element): Element | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (getComputedStyle(at).position !== 'static') {
      return at
    }
  }
  return null
}

const zwsp = String.fromCodePoint(0x200b)
const long = `echo ${'x'.repeat(200)}${zwsp}done`
const markName = '[aria-hidden="true"][title] + .sr-only'

function renderParts(parts: MessagePart[], foldEveryRun = false) {
  render(
    <ChatConfigProvider value={resolveChatConfig()}>
      <AgentMessageParts
        message={{ id: 'm1', role: 'assistant', parts }}
        foldEveryRun={foldEveryRun}
        onApprovalAnswer={() => {}}
      />
    </ChatConfigProvider>,
  )
}

/** Each box that clips or scrolls marked text places its marks' names itself, so a name past its
 *  edge is clipped and scrolled with the marks instead of widening or lengthening the thread. */
function expectNamesHeldBy(selector: string) {
  const boxes = [...document.querySelectorAll(selector)].filter((box) =>
    box.querySelector(markName),
  )
  expect(boxes.length).toBeGreaterThan(0)
  for (const box of boxes) {
    for (const name of box.querySelectorAll(markName)) {
      expect(box.contains(containingBlock(name))).toBe(true)
    }
  }
}

const bash = (status: ToolCallPart['status'], command: string): ToolCallPart => ({
  kind: 'tool_call',
  id: 'b1',
  name: 'Bash',
  args: JSON.stringify({ command }),
  status,
  result: 'ok',
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a hidden character marked in a box that clips or scrolls it', () => {
  it("keeps its name inside a call's truncated header and its opened arguments", () => {
    renderParts([bash('ok', long)])
    expectNamesHeldBy('.truncate')
    fireEvent.click(screen.getByRole('button', { name: /Bash/ }))
    expectNamesHeldBy('pre')
  })

  it("keeps its name inside a running call's clamped lines", () => {
    vi.useFakeTimers()
    renderParts(
      [
        { ...bash('ok', 'ls'), id: 't1' },
        { ...bash('running', long), id: 't2' },
      ],
      true,
    )
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expectNamesHeldBy('[data-testid="running-call"] .line-clamp-10')
  })

  it("keeps its name inside a decision's truncated note and action", () => {
    renderParts([
      {
        ...bash('ok', 'ls'),
        decision: {
          status: 'approved',
          by: 'auto-reviewer',
          note: `rules ${'x'.repeat(200)}${zwsp}saved`,
          action: long,
        },
      },
    ])
    expectNamesHeldBy('[data-testid="tool-decision"] .truncate')
    expectNamesHeldBy('[data-testid="decision-action"]')
  })

  it("keeps its name inside an approval's scrolling command", () => {
    renderParts([{ kind: 'approval', id: 'a1', approvalKind: 'confirm', command: long }])
    expectNamesHeldBy('[data-testid="approval-part"] pre')
  })

  it("keeps its name inside an option's scrolling preview", () => {
    renderParts([
      {
        kind: 'approval',
        id: 'q1',
        approvalKind: 'ask',
        questions: [
          {
            question: 'Which file?',
            header: 'File',
            options: [{ label: 'notes.txt', preview: `${'line\n'.repeat(200)}${long}` }],
          },
        ],
      },
    ])
    expectNamesHeldBy('section')
  })
})
