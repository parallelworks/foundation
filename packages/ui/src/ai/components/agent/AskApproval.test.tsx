// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatConfigProvider, resolveChatConfig } from '../../core/config'
import type { ApprovalPart, ApprovalQuestion } from '../../types'
import { AskAnswered, AskApproval } from './AskApproval'

vi.mock('../../ui/Markdown', () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => <div data-testid="markdown">{children}</div>,
}))

const database: ApprovalQuestion = {
  question: 'Which database?',
  header: 'Database',
  options: [{ label: 'Postgres', description: 'Relational' }, { label: 'Mongo' }],
}
const auth: ApprovalQuestion = {
  question: 'Which auth?',
  options: [{ label: 'OAuth' }, { label: 'SAML' }],
}
const checks: ApprovalQuestion = {
  question: 'Which checks?',
  header: 'Checks',
  multiSelect: true,
  options: [{ label: 'Lint' }, { label: 'Tests' }, { label: 'E2E' }],
}
const notes: ApprovalQuestion = { question: 'Anything else?', header: 'Notes' }

function renderAsk(questions: ApprovalQuestion[]) {
  const onAnswer = vi.fn()
  render(
    <ChatConfigProvider value={resolveChatConfig()}>
      <AskApproval
        part={{ kind: 'approval', id: 'q1', approvalKind: 'ask', questions }}
        onAnswer={onAnswer}
      />
    </ChatConfigProvider>,
  )
  return onAnswer
}

const tab = (name: string) => screen.getByRole('tab', { name })

const addNotes = () => screen.getByRole('button', { name: 'Add notes' })
const notesField = () => screen.getByRole('textbox', { name: 'Notes' })
const pressN = (target: Element) => fireEvent.keyDown(target, { key: 'n', code: 'KeyN' })
const option = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) })
// The option's card: its pick button and, once it is picked, its notes.
const card = (label: string) => within(option(label).parentElement as HTMLElement)

// The question left behind stays until its exit ends, a frame after the switch.
const switched = () => waitFor(() => expect(screen.getAllByRole('tabpanel')).toHaveLength(1))

beforeEach(() => window.sessionStorage.clear())

describe('pending answer drafts', () => {
  it('returns to the same question with picks, notes and untrimmed text, without sending', async () => {
    const onAnswer = vi.fn()
    const part: ApprovalPart = {
      kind: 'approval',
      id: 'q1',
      approvalKind: 'ask',
      questions: [database, checks],
    }
    const ask = <AskApproval part={part} onAnswer={onAnswer} />
    const { unmount } = render(ask)
    pressN(option('Postgres'))
    fireEvent.change(notesField(), { target: { value: 'with replicas' } })
    fireEvent.click(tab('Checks'))
    await switched()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Lint' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Your answer' }), {
      target: { value: ' and the docs build ' },
    })
    unmount()

    render(ask)
    expect(tab('Checks')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('checkbox', { name: 'Lint' })).toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Your answer' })).toHaveValue(' and the docs build ')
    expect(onAnswer).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }))
    expect(onAnswer).toHaveBeenCalledWith('q1', {
      kind: 'ask',
      answers: [
        { picked: ['Postgres'], notes: 'with replicas' },
        { picked: ['Lint'], text: 'and the docs build' },
      ],
    })
  })

  it('keeps a draft with its approval and reader until the question is resolved', () => {
    const part: ApprovalPart = {
      kind: 'approval',
      id: 'q1',
      approvalKind: 'ask',
      questions: [database],
    }
    const pending = (id: string, readerId: string) => (
      <ChatConfigProvider value={{ ...resolveChatConfig(), readerId }}>
        <AskApproval part={{ ...part, id }} onAnswer={vi.fn()} />
      </ChatConfigProvider>
    )
    const field = () => screen.getByRole('textbox', { name: 'Your answer' })
    const { rerender } = render(pending('q1', 'alice'))
    fireEvent.change(field(), { target: { value: 'SQLite' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    rerender(pending('q2', 'alice'))
    expect(field()).toHaveValue('')
    rerender(pending('q1', 'bob'))
    expect(field()).toHaveValue('')
    rerender(pending('q1', 'alice'))
    expect(field()).toHaveValue('SQLite')
    rerender(
      <ChatConfigProvider value={{ ...resolveChatConfig(), readerId: 'alice' }}>
        <AskAnswered part={{ ...part, resolved: true }} />
      </ChatConfigProvider>,
    )
    rerender(pending('q1', 'alice'))
    expect(field()).toHaveValue('')
  })
})

describe('AskApproval with several questions', () => {
  it('shows a tab per question, named by its header or its place', () => {
    renderAsk([database, auth])
    expect(screen.getByRole('tablist', { name: 'Questions' })).toBeInTheDocument()
    expect(tab('Database')).toHaveAttribute('aria-selected', 'true')
    expect(tab('Q2')).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByText('Which database?')).toBeVisible()
    expect(screen.getByText('0 of 2 answered')).toBeInTheDocument()
  })

  it('moves on to the next question with a pick, focusing its first choice', () => {
    renderAsk([database, auth, checks])
    fireEvent.click(screen.getByRole('button', { name: /Postgres/ }))
    expect(tab('Q2')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'OAuth' })).toHaveFocus()
    expect(screen.getByText('1 of 3 answered')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'SAML' }))
    expect(screen.getByRole('checkbox', { name: 'Lint' })).toHaveFocus()
  })

  it('sends one answer per question, a blank one included', () => {
    const onAnswer = renderAsk([database, auth])
    fireEvent.click(screen.getByRole('button', { name: /Postgres/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }))
    expect(onAnswer).toHaveBeenCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Postgres'] }, {}],
    })
  })

  it('offers Next until the last question, moving on without sending', async () => {
    const onAnswer = renderAsk([checks, auth])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Lint' }))
    expect(screen.queryByRole('button', { name: 'Submit answers' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await switched()
    expect(onAnswer).not.toHaveBeenCalled()
    expect(tab('Q2')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'OAuth' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }))
    expect(onAnswer).toHaveBeenCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Lint'] }, {}],
    })
  })

  it('takes a typed answer in place of a pick, and a later pick in place of it', async () => {
    const onAnswer = renderAsk([database, auth])
    fireEvent.click(screen.getByRole('button', { name: /Postgres/ }))
    fireEvent.click(tab('Database'))
    await switched()
    fireEvent.change(screen.getByRole('textbox', { name: 'Your answer' }), {
      target: { value: 'SQLite' },
    })
    expect(screen.getByRole('button', { name: /Postgres/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await switched()
    fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }))
    expect(onAnswer).toHaveBeenLastCalledWith('q1', {
      kind: 'ask',
      answers: [{ text: 'SQLite' }, {}],
    })
    fireEvent.click(tab('Database'))
    await switched()
    fireEvent.click(screen.getByRole('button', { name: /Mongo/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }))
    expect(onAnswer).toHaveBeenLastCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Mongo'] }, {}],
    })
  })

  it('moves on from a typed answer with Enter, and keeps a blank one waiting', () => {
    renderAsk([notes, auth])
    const field = screen.getByRole('textbox', { name: 'Your answer' })
    fireEvent.submit(field)
    expect(tab('Notes')).toHaveAttribute('aria-selected', 'true')
    fireEvent.change(field, { target: { value: 'Keep the cache' } })
    fireEvent.submit(field)
    expect(tab('Q2')).toHaveAttribute('aria-selected', 'true')
  })

  it('focuses Submit once the last question has its answer', () => {
    renderAsk([database, auth])
    fireEvent.click(tab('Q2'))
    fireEvent.click(screen.getByRole('button', { name: 'SAML' }))
    expect(screen.getByRole('button', { name: 'Submit answers' })).toHaveFocus()
  })

  it('ends the actions with the primary one, after Chat about this', async () => {
    renderAsk([database, auth])
    const chat = screen.getByRole('button', { name: 'Chat about this' })
    expect(chat.compareDocumentPosition(screen.getByRole('button', { name: 'Next' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await switched()
    expect(
      chat.compareDocumentPosition(screen.getByRole('button', { name: 'Submit answers' })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('sends the answers so far to chat about them instead', () => {
    const onAnswer = renderAsk([database, auth])
    fireEvent.click(screen.getByRole('button', { name: /Mongo/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Chat about this' }))
    expect(onAnswer).toHaveBeenCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Mongo'] }, {}],
      chat: true,
    })
  })

  it('takes no notes on a multi-select question or one without options', async () => {
    renderAsk([checks, notes])
    pressN(screen.getByRole('checkbox', { name: 'Lint' }))
    expect(screen.queryByRole('button', { name: 'Add notes' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
    fireEvent.click(tab('Notes'))
    await switched()
    expect(screen.getByRole('textbox', { name: 'Your answer' })).toHaveAttribute(
      'placeholder',
      'Type your answer…',
    )
    expect(screen.queryByRole('button', { name: 'Add notes' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
  })

  it('picks an option with N without moving on, and keeps its notes across tabs', async () => {
    renderAsk([database, auth])
    pressN(option('Postgres'))
    expect(option('Postgres')).toHaveAttribute('aria-pressed', 'true')
    expect(tab('Database')).toHaveAttribute('aria-selected', 'true')
    expect(notesField()).toHaveFocus()
    fireEvent.change(notesField(), { target: { value: 'with read replicas' } })
    fireEvent.click(tab('Q2'))
    await switched()
    expect(screen.queryByRole('button', { name: 'Add notes' })).not.toBeInTheDocument()
    fireEvent.click(tab('Database'))
    await switched()
    expect(notesField()).toHaveValue('with read replicas')
  })
})

describe('AskApproval with one question', () => {
  it('sends a pick only with Send, focusing it, and takes a change of mind before then', () => {
    const onAnswer = renderAsk([database])
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.getByText('Relational')).toBeInTheDocument()
    const send = screen.getByRole('button', { name: 'Send' })
    expect(send).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Postgres/ }))
    expect(onAnswer).not.toHaveBeenCalled()
    expect(send).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: /Mongo/ }))
    expect(screen.getByRole('button', { name: /Postgres/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(onAnswer).not.toHaveBeenCalled()
    fireEvent.click(send)
    expect(onAnswer).toHaveBeenCalledWith('q1', { kind: 'ask', answers: [{ picked: ['Mongo'] }] })
  })

  it('ticks multi-select options in option order, with the typed text while there is any', () => {
    const onAnswer = renderAsk([checks])
    fireEvent.click(screen.getByRole('checkbox', { name: 'E2E' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Lint' }))
    const field = screen.getByRole('textbox', { name: 'Your answer' })
    expect(field).toHaveAttribute('placeholder', 'Write my own answer…')
    fireEvent.change(field, { target: { value: 'and the docs build' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onAnswer).toHaveBeenLastCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Lint', 'E2E'], text: 'and the docs build' }],
    })
    fireEvent.change(field, { target: { value: '  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onAnswer).toHaveBeenLastCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Lint', 'E2E'] }],
    })
  })

  it('sends a typed answer with Send or Enter', () => {
    const onAnswer = renderAsk([database])
    const field = screen.getByRole('textbox', { name: 'Your answer' })
    fireEvent.change(field, { target: { value: 'SQLite' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onAnswer).toHaveBeenLastCalledWith('q1', { kind: 'ask', answers: [{ text: 'SQLite' }] })
    fireEvent.change(field, { target: { value: 'Redis' } })
    fireEvent.submit(field)
    expect(onAnswer).toHaveBeenLastCalledWith('q1', { kind: 'ask', answers: [{ text: 'Redis' }] })
  })

  it("opens notes inside the picked option's card, which a new pick takes along", () => {
    const onAnswer = renderAsk([database])
    expect(screen.queryByRole('button', { name: 'Add notes' })).not.toBeInTheDocument()
    fireEvent.click(option('Postgres'))
    expect(card('Postgres').getByRole('button', { name: 'Add notes' })).toHaveAttribute(
      'aria-keyshortcuts',
      'N',
    )
    fireEvent.click(addNotes())
    const field = card('Postgres').getByRole('textbox', { name: 'Notes' })
    expect(field).toHaveFocus()
    expect(field).toHaveAttribute('placeholder', 'Add notes…')
    fireEvent.change(field, { target: { value: ' with read replicas ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onAnswer).toHaveBeenLastCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Postgres'], notes: 'with read replicas' }],
    })
    fireEvent.click(option('Mongo'))
    expect(card('Postgres').queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
    expect(card('Mongo').getByRole('textbox', { name: 'Notes' })).toHaveValue(
      ' with read replicas ',
    )
    fireEvent.submit(notesField())
    expect(onAnswer).toHaveBeenLastCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Mongo'], notes: 'with read replicas' }],
    })
  })

  it('leaves the notes out of a typed answer, and brings them back with a pick', () => {
    const onAnswer = renderAsk([database])
    fireEvent.click(option('Postgres'))
    fireEvent.click(addNotes())
    fireEvent.change(notesField(), { target: { value: 'with read replicas' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Your answer' }), {
      target: { value: 'SQLite' },
    })
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onAnswer).toHaveBeenLastCalledWith('q1', { kind: 'ask', answers: [{ text: 'SQLite' }] })
    fireEvent.click(option('Postgres'))
    expect(notesField()).toHaveValue('with read replicas')
  })

  it("picks the focused option with N, opens the pick's notes from Send, and types N into a field", () => {
    const onAnswer = renderAsk([database])
    pressN(screen.getByRole('textbox', { name: 'Your answer' }))
    pressN(screen.getByRole('button', { name: 'Send' }))
    fireEvent.keyDown(option('Postgres'), { key: 'n', code: 'KeyN', metaKey: true })
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
    expect(option('Postgres')).toHaveAttribute('aria-pressed', 'false')
    pressN(option('Mongo'))
    expect(option('Mongo')).toHaveAttribute('aria-pressed', 'true')
    expect(card('Mongo').getByRole('textbox', { name: 'Notes' })).toHaveFocus()
    expect(onAnswer).not.toHaveBeenCalled()
    fireEvent.keyDown(notesField(), { key: 'Escape' })
    pressN(screen.getByRole('button', { name: 'Send' }))
    expect(card('Mongo').getByRole('textbox', { name: 'Notes' })).toHaveFocus()
  })

  it('closes empty notes with Escape, back on their button, and keeps notes with text', () => {
    renderAsk([database])
    fireEvent.click(option('Postgres'))
    fireEvent.click(addNotes())
    fireEvent.change(notesField(), { target: { value: '  ' } })
    fireEvent.keyDown(notesField(), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
    expect(addNotes()).toHaveFocus()
    fireEvent.click(addNotes())
    expect(notesField()).toHaveValue('')
    fireEvent.change(notesField(), { target: { value: 'replicas' } })
    fireEvent.keyDown(notesField(), { key: 'Escape' })
    expect(notesField()).toHaveValue('replicas')
  })

  it('sends a multi-select question with nothing ticked', () => {
    const onAnswer = renderAsk([checks])
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onAnswer).toHaveBeenCalledWith('q1', { kind: 'ask', answers: [{}] })
  })

  it('takes typed text for a question without options, never taking focus as it arrives', () => {
    const onAnswer = renderAsk([notes])
    const field = screen.getByRole('textbox', { name: 'Your answer' })
    expect(field).not.toHaveFocus()
    expect(field).toHaveAttribute('placeholder', 'Type your answer…')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    fireEvent.change(field, { target: { value: 'Keep the cache' } })
    fireEvent.submit(field)
    expect(onAnswer).toHaveBeenCalledWith('q1', {
      kind: 'ask',
      answers: [{ text: 'Keep the cache' }],
    })
  })
})

describe('AskApproval it cannot answer', () => {
  it('says to answer in the terminal when it can read no questions', () => {
    renderAsk([])
    expect(screen.getByText('Waiting for an answer in the terminal')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('names who has to answer, listing the questions and their choices', () => {
    render(
      <ChatConfigProvider value={resolveChatConfig()}>
        <AskApproval
          part={{
            kind: 'approval',
            id: 'q1',
            approvalKind: 'ask',
            questions: [database, auth],
            waitingOn: 'Dana',
          }}
        />
      </ChatConfigProvider>,
    )
    expect(screen.getByText('Which auth?')).toBeInTheDocument()
    expect(screen.getByText(/OAuth · SAML/)).toBeInTheDocument()
    expect(screen.getByText('Waiting for Dana to answer')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

const layout: ApprovalQuestion = {
  question: 'Which layout?',
  header: 'Layout',
  options: [
    { label: 'Sidebar', preview: '| nav | body |\n|-----|------|\n| a   | b    |' },
    { label: 'Tabs', preview: '```ts\nconst tabs = ["Overview"]\n```' },
    { label: 'Single page' },
  ],
}

const pane = (label: string) => screen.getByRole('region', { name: `Preview: ${label}` })

describe('AskApproval with option previews', () => {
  it('shows a mockup as written, and a preview that fences its own code as markdown', () => {
    renderAsk([layout])
    expect(within(pane('Sidebar')).queryByTestId('markdown')).not.toBeInTheDocument()
    expect(pane('Sidebar').querySelector('pre')?.textContent).toBe(
      '| nav | body |\n|-----|------|\n| a   | b    |',
    )
    fireEvent.focus(screen.getByRole('button', { name: 'Tabs' }))
    expect(within(pane('Tabs')).getByTestId('markdown').textContent).toBe(
      '```ts\nconst tabs = ["Overview"]\n```',
    )
  })

  it('lays every preview in the pane, reaching only the shown one, so it is as tall as the tallest', () => {
    renderAsk([layout])
    expect(screen.getAllByRole('region')).toEqual([pane('Sidebar')])
    const tabs = screen.getByText(/const tabs = \["Overview"\]/).closest('section')
    expect(tabs).toHaveAttribute('aria-hidden', 'true')
    expect(tabs).toHaveAttribute('inert')
    fireEvent.focus(screen.getByRole('button', { name: 'Tabs' }))
    expect(screen.getAllByRole('region')).toEqual([pane('Tabs')])
    expect(pane('Tabs')).not.toHaveAttribute('inert')
  })

  it('says when the focused option or the own answer has no preview', () => {
    renderAsk([layout])
    fireEvent.focus(screen.getByRole('button', { name: 'Single page' }))
    expect(pane('Single page')).toHaveTextContent('No preview for this option')
    fireEvent.focus(screen.getByRole('textbox', { name: 'Your answer' }))
    expect(pane('Your answer')).toHaveTextContent('No preview for this option')
  })

  it('follows a pointer that rests on an option', () => {
    vi.useFakeTimers()
    try {
      renderAsk([layout])
      fireEvent.mouseEnter(screen.getByRole('button', { name: 'Tabs' }))
      expect(pane('Sidebar')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(150))
      expect(pane('Tabs')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it("sends the notes with the pick they are opened on, showing that pick's preview", () => {
    const onAnswer = renderAsk([layout])
    fireEvent.click(option('Tabs'))
    fireEvent.focus(option('Sidebar'))
    fireEvent.click(card('Tabs').getByRole('button', { name: 'Add notes' }))
    fireEvent.focus(notesField())
    expect(pane('Tabs')).toBeInTheDocument()
    fireEvent.change(notesField(), { target: { value: ' narrower ' } })
    expect(onAnswer).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onAnswer).toHaveBeenCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Tabs'], notes: 'narrower' }],
    })
  })

  it('sends the pick with its notes on Enter in them, empty or not', () => {
    const onAnswer = renderAsk([layout])
    pressN(option('Sidebar'))
    fireEvent.submit(notesField())
    expect(onAnswer).toHaveBeenLastCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Sidebar'] }],
    })
    fireEvent.change(notesField(), { target: { value: 'something in between' } })
    fireEvent.submit(notesField())
    expect(onAnswer).toHaveBeenLastCalledWith('q1', {
      kind: 'ask',
      answers: [{ picked: ['Sidebar'], notes: 'something in between' }],
    })
  })

  it("leaves a multi-select question's previews and notes out", () => {
    renderAsk([{ ...layout, multiSelect: true }])
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
  })
})
