import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { Checkbox } from '../../../components/Checkbox'
import { fieldBox, focusOutline } from '../../../components/fieldBox'
import { ariaKeyShortcuts, Kbd, matchesShortcut } from '../../../components/Kbd'
import { useStrings } from '../../../components/Provider'
import { TabPanel, Tabs } from '../../../components/Tabs'
import { cx } from '../../../cx'
import { ChatIcon, CheckIcon, CommentIcon } from '../../../icons'
import { hiddenCount, sanitizeLabel } from '../../agent/toolfmt'
import { type PartRendererProps, useChatConfig } from '../../core/config'
import type { ApprovalPart, ApprovalQuestion, ApprovalQuestionAnswer } from '../../types'
import Markdown from '../../ui/Markdown'
import { DRAFT_MAX_LENGTH } from '../chatDraft'
import { SendingMark, useAnswerSending } from './answerSending'
import { holdsMarks, ShownText } from './ShownText'

/** What the reader has given one question so far. */
interface Given {
  picked: string[]
  text: string
  /** The typed text, not a pick, answers a single-select question. */
  own: boolean
  notes: string
}

const unanswered: Given = { picked: [], text: '', own: false, notes: '' }

interface AskDraft {
  given: Given[]
  active: number
}

function useAskDraftKey(id: string) {
  const { readerId } = useChatConfig()
  return `aiAskDraft:${JSON.stringify([readerId, id])}`
}

function readAskDraft(key: string, questions: ApprovalQuestion[]): AskDraft {
  try {
    const raw = window.sessionStorage.getItem(key)
    if (raw) {
      const draft: AskDraft = JSON.parse(raw)
      if (
        Number.isInteger(draft.active) &&
        draft.active >= 0 &&
        draft.active < questions.length &&
        Array.isArray(draft.given) &&
        draft.given.length === questions.length &&
        draft.given.every(
          (g) =>
            typeof g?.text === 'string' &&
            typeof g.notes === 'string' &&
            typeof g.own === 'boolean' &&
            Array.isArray(g.picked) &&
            g.picked.every((label) => typeof label === 'string'),
        )
      ) {
        return draft
      }
    }
  } catch {}
  return { given: questions.map(() => unanswered), active: 0 }
}

function storeAskDraft(key: string, draft?: AskDraft) {
  try {
    const raw = draft?.given.some((g) => g.picked.length || g.text || g.notes)
      ? JSON.stringify(draft)
      : ''
    if (raw && raw.length <= DRAFT_MAX_LENGTH) {
      window.sessionStorage.setItem(key, raw)
    } else {
      window.sessionStorage.removeItem(key)
    }
  } catch {
    // The form still works when the browser blocks storage.
  }
}

type QuestionKind = 'single' | 'multi' | 'text'

function kindOf(question: ApprovalQuestion): QuestionKind {
  if ((question.options ?? []).length === 0) {
    return 'text'
  }
  return question.multiSelect ? 'multi' : 'single'
}

// The part of an option that picks it; a single-select option's card holds it and its notes.
const optionHit = 'flex w-full items-start gap-2 px-3 py-1.5 text-left text-xs hover:theme-hover'
const optionRow = cx(optionHit, 'rounded-md border')
const primaryButton =
  'px-3 py-1 text-xs font-medium rounded-full bg-(--theme-accent) text-(--theme-accent-text) disabled:opacity-50'
const outlineButton =
  'px-3 py-1 text-xs font-medium rounded-full border theme-border hover:theme-hover'
const quietButton = 'px-3 py-1 text-xs rounded-full theme-muted-text hover:theme-hover'
// Room for the mark of an answer on its way, and off while one is.
const sendable = 'inline-flex items-center gap-1.5 disabled:opacity-50'

function hasPreview(preview: string | undefined): preview is string {
  return !!preview?.trim()
}

function showsPreviews(question: ApprovalQuestion): boolean {
  return (
    kindOf(question) === 'single' && (question.options ?? []).some((o) => hasPreview(o.preview))
  )
}

function takesNotes(question: ApprovalQuestion): boolean {
  return kindOf(question) === 'single'
}

const notesShortcut = 'N'

// Where focus goes as the notes open, and back to as they close.
const notesTarget = { notes: '[data-notes]', addNotes: '[data-add-notes]' } as const

// The shortcut is a letter, so it never fires while the reader is typing one.
function typingIn(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'))
  )
}

function answerOf(question: ApprovalQuestion, given: Given | undefined): ApprovalQuestionAnswer {
  // In option order, however they were ticked.
  const picked = (question.options ?? [])
    .map((o) => o.label)
    .filter((label) => given?.picked.includes(label))
  // A single-select question takes a pick or typed text, not both.
  const text = given && (kindOf(question) !== 'single' || given.own) ? given.text.trim() : ''
  // Notes are shown on the pick, so they go only with one.
  const notes = given && takesNotes(question) && picked.length > 0 ? given.notes.trim() : ''
  return {
    ...(picked.length > 0 ? { picked } : {}),
    ...(text ? { text } : {}),
    ...(notes ? { notes } : {}),
  }
}

// Read as markdown only when it fences its own code.
function PreviewText({ preview }: { preview: string }) {
  if (plainCode(preview)) {
    return <Markdown>{preview}</Markdown>
  }
  return (
    <pre className="py-1 font-mono leading-5 whitespace-pre">
      <ShownText text={preview.replace(/\n+$/, '')} multiline strict />
    </pre>
  )
}

// Markdown draws a preview's code highlighted, but anything outside a code block is rendered too, and
// raw HTML, math and diagrams decode characters of their own, which the hidden check can't see in the
// source. So only a preview that is one fenced code block, not math or a diagram, with no hidden
// character, is drawn as Markdown; any other shows as text, marked.
const FENCE = /^ {0,3}(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n? {0,3}\1[`~]*[ \t]*\n*$/
const RENDERED_LANGUAGES = /^(math|latex|katex|tex|mermaid)\b/i

function plainCode(preview: string): boolean {
  const fence = FENCE.exec(preview)
  if (!fence) {
    return false
  }
  const [, marks = '', info = '', body = ''] = fence
  return (
    !RENDERED_LANGUAGES.test(info.trim()) &&
    !new RegExp(`^ {0,3}${marks[0] === '~' ? '~' : '`'}{3,}`, 'm').test(body) &&
    hiddenCount(preview, { multiline: true, strict: true }) === 0
  )
}

// A pointer passing over the options doesn't flash each preview.
const previewHoverDelay = 150

function hasAnswer(answer: ApprovalQuestionAnswer | undefined): boolean {
  return (answer?.picked?.length ?? 0) > 0 || !!answer?.text || !!answer?.notes
}

function joinAnswer(answer: ApprovalQuestionAnswer | undefined): string {
  return [...(answer?.picked ?? []), ...(answer?.text ? [answer.text] : [])].join(', ')
}

export function AskApproval({
  part,
  onAnswer,
}: {
  part: ApprovalPart
  onAnswer?: PartRendererProps['onApprovalAnswer']
}) {
  const draftKey = useAskDraftKey(part.id)
  const questions = part.questions ?? []
  // An ask with no questions this card can read is answered where it was asked.
  if (!onAnswer || questions.length === 0) {
    return <AskPending part={part} questions={questions} />
  }
  return (
    <AskForm
      key={draftKey}
      draftKey={draftKey}
      id={part.id}
      questions={questions}
      onAnswer={onAnswer}
    />
  )
}

function AskPending({ part, questions }: { part: ApprovalPart; questions: ApprovalQuestion[] }) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  return (
    <>
      {questions.map((q) => (
        <div key={q.question} className="space-y-0.5">
          <div className="text-sm">
            <ShownText text={q.question} multiline strict />
          </div>
          {(q.options ?? []).length > 0 && (
            <div className="text-xs theme-muted-text">
              <span className="font-medium">{t.approvalOptions}: </span>
              <ShownText text={(q.options ?? []).map((o) => o.label).join(' · ')} strict />
            </div>
          )}
        </div>
      ))}
      <div className="text-xs theme-muted-text">
        {part.waitingOn ? t.approvalWaitingOn(part.waitingOn) : t.approvalPending}
      </div>
    </>
  )
}

function AskForm({
  draftKey,
  id,
  questions,
  onAnswer,
}: {
  draftKey: string
  id: string
  questions: ApprovalQuestion[]
  onAnswer: NonNullable<PartRendererProps['onApprovalAnswer']>
}) {
  const { strings } = useChatConfig()
  const { common } = useStrings()
  const t = strings.agentTranscript
  const [draft, setDraft] = useState(() => readAskDraft(draftKey, questions))
  const { given, active } = draft
  const setGiven = (given: Given[]) => setDraft((prev) => ({ ...prev, given }))
  const setActive = (active: number) => setDraft((prev) => ({ ...prev, active }))
  useEffect(() => storeAskDraft(draftKey, draft), [draftKey, draft])
  // Notes stay open once they hold text; until then they are a button that opens them.
  const [notesOpen, setNotesOpen] = useState<boolean[]>(() => questions.map(() => false))
  const body = useRef<HTMLDivElement>(null)
  const submit = useRef<HTMLButtonElement>(null)
  // What an answer moves focus to isn't rendered (the next question) or enabled (a lone
  // question's Send) until after it, so focus moves in an effect.
  const focusNext = useRef<number | 'submit' | 'notes' | 'addNotes' | null>(null)
  const several = questions.length > 1
  const answers = questions.map((q, i) => answerOf(q, given[i]))

  const { sending, answer } = useAnswerSending<'chat' | 'submit'>(id, onAnswer)
  const busy = sending !== null
  const send = (all: ApprovalQuestionAnswer[], chat: boolean) =>
    answer(chat ? 'chat' : 'submit', {
      kind: 'ask',
      answers: all,
      ...(chat ? { chat: true } : {}),
    })

  const moveTo = (i: number) => {
    focusNext.current = i
    setActive(i)
  }

  // Enter in a lone question's field sends it; a pick only chooses, so it can still be changed.
  const done = (i: number, next: Given, entered: boolean) => {
    const all = given.map((g, j) => (j === i ? next : g))
    setGiven(all)
    if (!several && entered) {
      send(
        questions.map((q, j) => answerOf(q, all[j])),
        false,
      )
    } else if (i < questions.length - 1) {
      moveTo(i + 1)
    } else {
      focusNext.current = 'submit'
    }
  }

  useEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next === 'submit') {
      submit.current?.focus()
    } else if (next === 'notes' || next === 'addNotes') {
      body.current?.querySelector<HTMLElement>(notesTarget[next])?.focus()
    } else if (next === active) {
      body.current?.querySelector<HTMLElement>('button, input')?.focus()
    }
  })

  const setNotes = (i: number, open: boolean) => {
    focusNext.current = open ? 'notes' : 'addNotes'
    setNotesOpen(notesOpen.map((o, j) => (j === i ? open : o)))
  }

  // N on an option picks it and opens its notes without moving on; elsewhere it opens the pick's.
  const notesKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const q = questions[active]
    if (!q || !takesNotes(q) || typingIn(e.target) || !matchesShortcut(e, notesShortcut)) {
      return
    }
    const g = given[active] ?? unanswered
    const focused =
      e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-option]') : null
    const label = focused ? q.options?.[Number(focused.dataset['option'])]?.label : g.picked[0]
    if (label === undefined) {
      return
    }
    e.preventDefault()
    setGiven(given.map((x, j) => (j === active ? { ...x, picked: [label], own: false } : x)))
    setNotes(active, true)
  }

  const fields = (q: ApprovalQuestion, i: number) => (
    <div ref={i === active ? body : undefined} className="space-y-2">
      <div className="text-sm">
        <ShownText text={q.question} multiline strict />
      </div>
      <AskQuestionFields
        question={q}
        given={given[i] ?? unanswered}
        notesOpen={notesOpen[i] ?? false}
        onNotesOpen={(open) => setNotes(i, open)}
        onChange={(next) => setGiven(given.map((g, j) => (j === i ? next : g)))}
        onPick={(next) => done(i, next, false)}
        onDone={(next) => done(i, next, true)}
      />
    </div>
  )

  const lone = questions[0]
  const loneKind = lone ? kindOf(lone) : 'text'
  const onLast = active === questions.length - 1
  return (
    // N opens the notes from anywhere in the card that isn't a field, Send included.
    <div role="none" className="space-y-2" onKeyDown={notesKey}>
      {several ? (
        <Tabs
          label={t.questionsLabel}
          items={questions.map((q, i) => ({
            value: String(i),
            label: (q.header && sanitizeLabel(q.header, { strict: true })) || t.questionTab(i + 1),
            ...(hasAnswer(answers[i])
              ? { icon: <CheckIcon aria-hidden="true" className="size-3.5" /> }
              : {}),
          }))}
          value={String(active)}
          onValueChange={(value) => setActive(Number(value))}
        >
          {questions.map((q, i) => (
            <TabPanel key={q.question} value={String(i)} className="pt-2">
              {fields(q, i)}
            </TabPanel>
          ))}
        </Tabs>
      ) : (
        lone && fields(lone, 0)
      )}
      {several && (
        <div className="text-xs theme-muted-text">
          {t.answeredCount(answers.filter(hasAnswer).length, questions.length)}
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2" aria-busy={busy || undefined}>
        <button
          type="button"
          disabled={busy}
          onClick={() => send(answers, true)}
          className={cx(several ? outlineButton : quietButton, sendable)}
        >
          {sending === 'chat' && <SendingMark />}
          {t.chatAboutThis}
        </button>
        <button
          ref={submit}
          type="button"
          onClick={() => (onLast ? send(answers, false) : moveTo(active + 1))}
          // Ticking none is an answer to a multi-select question.
          disabled={busy || (!several && loneKind !== 'multi' && !hasAnswer(answers[0]))}
          className={cx(primaryButton, sendable)}
        >
          {sending === 'submit' && <SendingMark />}
          {several ? (onLast ? t.submitAnswers : common.next) : common.send}
        </button>
      </div>
    </div>
  )
}

function AskQuestionFields({
  question,
  given,
  notesOpen,
  onNotesOpen,
  onChange,
  onPick,
  onDone,
}: {
  question: ApprovalQuestion
  given: Given
  notesOpen: boolean
  onNotesOpen: (open: boolean) => void
  onChange: (next: Given) => void
  onPick: (next: Given) => void
  onDone: (next: Given) => void
}) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  const kind = kindOf(question)
  const options = question.options ?? []
  // options.length stands for the own-answer row.
  const [shown, setShown] = useState(() =>
    Math.max(
      options.findIndex((o) => given.picked.includes(o.label)),
      0,
    ),
  )
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(hover.current), [])
  const show = (i: number) => {
    clearTimeout(hover.current)
    setShown(i)
  }
  const typed = given.text.trim() !== ''
  const submitOwn = (e: FormEvent) => {
    e.preventDefault()
    // A blank answer is one still being written.
    if (typed) {
      onDone(given)
    }
  }
  const type = (text: string) =>
    onChange(kind === 'single' ? { ...given, text, own: true, picked: [] } : { ...given, text })

  if (kind === 'text') {
    return (
      <form onSubmit={submitOwn}>
        <input
          value={given.text}
          onChange={(e) => type(e.target.value)}
          aria-label={t.ownAnswerLabel}
          placeholder={t.typeYourAnswer}
          className={fieldBox({ size: 'sm' })}
        />
      </form>
    )
  }
  const previews = showsPreviews(question)
  const ownChosen = typed && (kind === 'multi' || given.own)
  const ownRow = (
    <form onSubmit={submitOwn}>
      <label
        className={cx(
          optionRow,
          'cursor-text focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-(--theme-focus)',
          ownChosen ? 'border-(--theme-focus)' : 'theme-border',
        )}
      >
        <ChoiceMark on={ownChosen} box={kind === 'multi'} />
        <input
          value={given.text}
          onChange={(e) => type(e.target.value)}
          onFocus={previews ? () => show(options.length) : undefined}
          aria-label={t.ownAnswerLabel}
          placeholder={t.writeOwnAnswer}
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-(--theme-placeholder)"
        />
      </label>
    </form>
  )
  if (kind === 'multi') {
    return (
      <div className="flex flex-col gap-1.5">
        {options.map((o) => (
          <label key={o.label} className={cx(optionRow, 'cursor-pointer theme-border')}>
            <Checkbox
              checked={given.picked.includes(o.label)}
              onCheckedChange={(on) =>
                onChange({
                  ...given,
                  picked: on
                    ? [...given.picked, o.label]
                    : given.picked.filter((label) => label !== o.label),
                })
              }
              className="mt-px"
            />
            <OptionText label={o.label} description={o.description} />
          </label>
        ))}
        {ownRow}
      </div>
    )
  }
  const submitNotes = (e: FormEvent) => {
    e.preventDefault()
    if (hasAnswer(answerOf(question, given))) {
      onDone(given)
    }
  }
  // Escape takes back notes opened by mistake; ones with text stay, as they would be sent.
  const closeNotes = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && given.notes.trim() === '') {
      e.preventDefault()
      e.stopPropagation()
      onChange({ ...given, notes: '' })
      onNotesOpen(false)
    }
  }
  // Under the pick's label, a button until the notes are opened or hold text, then the field,
  // both one height so opening them moves nothing.
  const pickNotes = (i: number) => (
    <div className="ps-9 pe-3 pb-2">
      {notesOpen || given.notes.trim() !== '' ? (
        <form onSubmit={submitNotes}>
          <input
            data-notes=""
            value={given.notes}
            onChange={(e) => onChange({ ...given, notes: e.target.value })}
            onKeyDown={closeNotes}
            onFocus={previews ? () => show(i) : undefined}
            aria-label={t.notesLabel}
            placeholder={t.notesPlaceholder}
            className={fieldBox({ size: 'sm' })}
          />
        </form>
      ) : (
        <button
          type="button"
          data-add-notes=""
          aria-keyshortcuts={ariaKeyShortcuts(notesShortcut)}
          onClick={() => onNotesOpen(true)}
          className={cx(
            '-ms-1.5 flex h-7 items-center gap-1.5 rounded px-1.5 text-xs theme-muted-text hover:theme-hover',
            focusOutline,
          )}
        >
          <CommentIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {t.addNotes}
          {/* A key to press means nothing without a keyboard. */}
          <Kbd
            keys={notesShortcut}
            size="xs"
            aria-hidden="true"
            className="pointer-coarse:hidden"
          />
        </button>
      )}
    </div>
  )
  // Rows rather than a radio group, so moving through them with the keyboard never picks one.
  // Notes belong to the pick, so they open inside its card, and a new pick takes them along.
  const rows = (
    <div className="flex flex-col gap-1.5">
      {options.map((o, i) => {
        const picked = given.picked.includes(o.label)
        return (
          <div
            key={o.label}
            className={cx(
              'rounded-md border has-[>button:focus-visible]:outline-2 has-[>button:focus-visible]:outline-offset-2 has-[>button:focus-visible]:outline-(--theme-focus)',
              picked ? 'border-(--theme-focus)' : 'theme-border',
            )}
          >
            <button
              type="button"
              data-option={i}
              aria-pressed={picked}
              onClick={() => onPick({ ...given, picked: [o.label], own: false })}
              {...(previews
                ? {
                    onFocus: () => show(i),
                    onMouseEnter: () => {
                      clearTimeout(hover.current)
                      hover.current = setTimeout(setShown, previewHoverDelay, i)
                    },
                    onMouseLeave: () => clearTimeout(hover.current),
                  }
                : {})}
              className={cx(
                optionHit,
                'outline-none',
                picked ? 'rounded-t-[5px]' : 'rounded-[5px]',
              )}
            >
              <ChoiceMark on={picked} box={false} />
              <OptionText label={o.label} description={o.description} />
            </button>
            {picked && pickNotes(i)}
          </div>
        )
      })}
      {ownRow}
    </div>
  )
  if (!previews) {
    return rows
  }
  return (
    <div className="@container/ask">
      <div className="flex flex-col gap-2 @md/ask:flex-row">
        <div className="shrink-0 @md/ask:w-56">{rows}</div>
        {/* Panes share one cell, so the tallest sets the height and nothing below shifts. */}
        <div className="grid min-w-0 flex-1 grid-cols-1 self-start">
          {options.map((o, i) => (
            <PreviewPane key={o.label} label={o.label} preview={o.preview} shown={i === shown} />
          ))}
          <PreviewPane
            label={t.ownAnswerLabel}
            preview={undefined}
            shown={shown === options.length}
          />
        </div>
      </div>
    </div>
  )
}

function PreviewPane({
  label,
  preview,
  shown,
}: {
  label: string
  preview: string | undefined
  shown: boolean
}) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  return (
    <section
      aria-label={t.previewOf(sanitizeLabel(label, { strict: true }))}
      aria-hidden={shown ? undefined : true}
      inert={!shown}
      className={cx(
        'col-start-1 row-start-1 max-h-[40vh] overflow-auto rounded-md border theme-border px-3 py-1.5 text-xs',
        holdsMarks,
        !shown && 'invisible',
      )}
    >
      <div aria-hidden="true" className="font-medium">
        <ShownText text={label} strict />
      </div>
      {hasPreview(preview) ? (
        <PreviewText preview={preview} />
      ) : (
        <div className="theme-muted-text">{t.noPreview}</div>
      )}
    </section>
  )
}

/** Drawn like a radio or checkbox; the row itself is the control. */
function ChoiceMark({ on, box }: { on: boolean; box: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'mt-px flex size-4 shrink-0 items-center justify-center border',
        box ? 'rounded' : 'rounded-full',
        on
          ? 'border-(--theme-focus) bg-(--theme-accent) text-(--theme-accent-text)'
          : 'border-(--theme-border-strong) bg-(--theme-input-bg)',
      )}
    >
      {on &&
        (box ? (
          <CheckIcon className="size-3" />
        ) : (
          <span className="size-1.5 rounded-full bg-(--theme-accent-text)" />
        ))}
    </span>
  )
}

function OptionText({ label, description }: { label: string; description?: string | undefined }) {
  return (
    <span className="min-w-0">
      <span className="block font-medium">
        <ShownText text={label} strict />
      </span>
      {description && (
        <span className="block theme-muted-text">
          <ShownText text={description} multiline strict />
        </span>
      )}
    </span>
  )
}

/** What the reader gave, set like their own message so it reads as their reply to the question above it. */
function AskReply({ answer }: { answer: ApprovalQuestionAnswer }) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  const given = joinAnswer(answer)
  return (
    <div
      className="ms-auto w-fit max-w-[85%] rounded-2xl px-3 py-1.5 text-sm reading-ink chat-ink chat-bubble-user whitespace-pre-wrap wrap-break-word"
      data-testid="ask-reply"
    >
      <span className="sr-only">{t.answered}: </span>
      {given ? (
        <span className="block">
          <ShownText text={given} multiline strict />
        </span>
      ) : (
        <span className="block italic">{t.notesOnly}</span>
      )}
      {answer.notes && (
        <span className="mt-0.5 block text-xs">
          <span className="font-medium">{t.notesLabel}</span>{' '}
          <ShownText text={answer.notes} multiline strict />
        </span>
      )}
    </div>
  )
}

/** An older record has one `answer` in place of `answers`. */
export function AskAnswered({ part }: { part: ApprovalPart }) {
  const draftKey = useAskDraftKey(part.id)
  // A send can fail. Only a resolved question has taken the answer.
  useEffect(() => storeAskDraft(draftKey), [draftKey])
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  const questions = part.questions ?? []
  const answers = part.answers
  const unpaired = questions.length === 0 ? (answers ?? []).filter(hasAnswer) : []
  const legacy = !answers && part.answer ? part.answer : undefined
  return (
    <>
      {questions.map((q, i) => {
        const answer = answers?.[i]
        return (
          <div key={q.question} className="space-y-1.5">
            <div className="text-sm theme-text">
              <ShownText text={q.question} multiline strict />
            </div>
            {answers &&
              (answer && hasAnswer(answer) ? (
                <AskReply answer={answer} />
              ) : (
                <div className="text-end italic">{t.noAnswer}</div>
              ))}
          </div>
        )
      })}
      {unpaired.map((answer, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a record's answers never reorder
        <AskReply key={i} answer={answer} />
      ))}
      {legacy && <AskReply answer={{ text: legacy }} />}
      {/* With no question to reply to, a reply alone doesn't say the ask was answered. */}
      {(part.chat || questions.length === 0) && (
        <div className="flex items-center gap-2">
          {part.chat ? (
            <ChatIcon aria-hidden="true" className="size-3.5" />
          ) : (
            <CheckIcon aria-hidden="true" className="size-3.5" />
          )}
          <span>{part.chat ? t.chatAboutThis : t.answered}</span>
        </div>
      )}
    </>
  )
}
