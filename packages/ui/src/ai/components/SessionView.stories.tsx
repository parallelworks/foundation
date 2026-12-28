import type { Meta, StoryObj } from '@storybook/react-vite'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { BranchIcon } from '../../icons'
import { FIND_IN_TRANSCRIPT_EVENT } from '../core/events'
import {
  type HistoryItem,
  historyItemText,
  historyMessages,
  makeAgentHistory,
  makeAgentTurn,
  makeApprovalPart,
  makeImageAttachments,
  makeLongConversation,
  makeMessage,
  makePaste,
  makePasteText,
  makeReplyStore,
  makeToolCallPart,
  StoryChat,
  StoryViewport,
} from '../stories/harness'
import type { ChatMessage } from '../types'
import { NoticeCard } from '../ui/Notice'
import ActivityLine from './agent/ActivityLine'
import type { RecalledMessage } from './ChatInput'
import type { MessageAction } from './ChatMessage'
import type { UnsentMessage } from './ChatMessageList'
import { ComposerImages } from './ComposerImages'
import { ImageUploadProgress } from './ImageUploadProgress'
import SessionView, { type SessionViewHandle } from './SessionView'

const meta: Meta = {
  title: 'Chat/Session view',
  component: SessionView,
  parameters: { layout: 'fullscreen' },
}

export default meta

const REPORT = `Opened the PR: **fix(e2e): the sign-in form no longer waits on the hero image** (#412).

**What it does**

- The form renders as soon as the session request answers, instead of waiting for \`hero.webp\` to finish loading.
- The test waits for the session response rather than a fixed timeout, so a slow runner makes it slower rather than flaky.
- The wait is in \`waitForSession.ts\`, beside the other test helpers, and \`signIn.spec.ts\` uses it.

**Runs in the description**

- Before: \`runs/before/\`, 7 failures in 40 runs, all at the 5s timeout.
- After: \`runs/after/\`, 40 of 40 passed on the same runners.

**Things I set up or ran into**

- The local stack from the test runs is still up. Stop it with \`docker compose down\` from the repository root.
- For the before runs, I pinned the runner image to last week's (\`runner:2026-11-03\`) so the asset loaded as slowly as it does in CI.
- Shard 7 failed once on an unrelated timeout in \`billing.spec.ts\`. I left it alone and noted it in the PR.

**Checks**

- \`npm test -- e2e/signIn\`: 40 passed.
- \`npm run lint\` and \`npm run typecheck\`: clean.
- The sign-in spec ran 3 times with \`--repeat-each\`: all passed.

New files are \`waitForSession.ts\` and its test in \`e2e/helpers/\`; the form change is in \`SignInForm.tsx\`.`

const session: ChatMessage[] = [
  makeMessage({
    id: 'prompt-1',
    role: 'user',
    content: 'Why is shard 12 failing? It times out on the sign-in form about one run in five.',
  }),
  makeAgentTurn(),
  makeMessage({
    id: 'prompt-2',
    role: 'user',
    content:
      'yes open a pr, and put the before and after runs in its description\nleave the shard 7 flake out of it',
  }),
  makeMessage({
    role: 'assistant',
    content: null,
    parts: [
      makeToolCallPart({ command: 'git push -u origin fix/sign-in-wait', resultLines: 3 }),
      makeToolCallPart({ command: 'gh pr create --base main --fill', resultLines: 2 }),
      { kind: 'text', text: REPORT },
    ],
  }),
]

type PinnedPromptArgs = { pinPrompt: boolean }

function PinnedPromptExample({ pinPrompt }: PinnedPromptArgs) {
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          key={String(pinPrompt)}
          sessionKey="story-pinned-prompt"
          messages={session}
          onSend={async () => true}
          flush
          foldEveryRun
          find
          pinPrompt={pinPrompt}
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** Once the prompt of the turn in view scrolls out of sight, its first line
 *  pins to the top of the transcript, as a terminal transcript pins it; a
 *  click goes back to it. */
export const PinnedPrompt: StoryObj<PinnedPromptArgs> = {
  args: { pinPrompt: true },
  argTypes: { pinPrompt: { control: 'boolean' } },
  render: (args) => <PinnedPromptExample {...args} />,
}

const delegated: ChatMessage[] = [
  makeMessage({
    id: 'delegated-prompt',
    role: 'user',
    content:
      'Find every test that waits on the sign-in form and list the ones that use a fixed timeout.',
    author: { id: 'main', username: 'main', name: 'Main conversation', kind: 'agent' },
  }),
  makeAgentTurn(),
]

/** A subagent's conversation, whose prompt the conversation that started it wrote: its name
 *  heads the prompt, with no avatar whose initials would read as a person's. */
export const AgentWrittenPrompt: StoryObj = {
  render: () => (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-agent-written-prompt"
          messages={delegated}
          onSend={async () => true}
          showAuthor
          currentUsername="alice"
          flush
          foldEveryRun
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  ),
}

const OPENABLE = [
  {
    id: 'opening-sign-in',
    title: 'Flaky sign-in test',
    messages: [...makeLongConversation(30, 'opening-sign-in').messages, ...session],
  },
  {
    id: 'opening-partitions',
    title: 'Partition limits',
    messages: makeLongConversation(40, 'opening-partitions').messages,
  },
]

type OpeningSessionArgs = { fetchMs: number }

function OpenedSession({
  id,
  messages,
  cached,
  fetchMs,
}: OpeningSessionArgs & { id: string; messages: ChatMessage[]; cached: boolean }) {
  const [shown, setShown] = useState<ChatMessage[] | null>(() =>
    cached ? messages.slice(0, -4) : null,
  )
  useEffect(() => {
    const timer = setTimeout(() => setShown(messages), fetchMs)
    return () => clearTimeout(timer)
  }, [messages, fetchMs])
  return (
    <SessionView
      sessionKey={id}
      messages={shown ?? []}
      loading={shown === null}
      onSend={async () => true}
      flush
      foldEveryRun
      workingIndicator={false}
    />
  )
}

function OpeningSessionExample({ fetchMs }: OpeningSessionArgs) {
  const [open, setOpen] = useState<{ id: string; cached: boolean } | null>(null)
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set())
  const session = OPENABLE.find((s) => s.id === open?.id)
  const openSession = (id: string) => {
    if (id === open?.id) {
      return
    }
    setOpen({ id, cached: visited.has(id) })
    setVisited((current) => new Set(current).add(id))
  }
  return (
    <StoryChat>
      <StoryViewport>
        <div className="flex h-full">
          <nav
            aria-label="Sessions"
            className="flex shrink-0 flex-col gap-1 p-2"
            style={{ width: 220, borderInlineEnd: '1px solid var(--theme-border)' }}
          >
            {OPENABLE.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-current={s.id === open?.id || undefined}
                onClick={() => openSession(s.id)}
                className="rounded-md px-2 py-1.5 text-start text-sm theme-text theme-hover"
                style={{ fontWeight: s.id === open?.id ? 600 : undefined }}
              >
                {s.title}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1">
            {session && open && (
              <OpenedSession key={session.id} {...session} cached={open.cached} fetchMs={fetchMs} />
            )}
          </div>
        </div>
      </StoryViewport>
    </StoryChat>
  )
}

/** Sessions opened from a list, as an agent host opens them. A first visit
 *  waits for the transcript; a return visit shows the copy the host kept at
 *  once, and the turns since land below it when its fetch answers, fetchMs
 *  later. Either way the view opens on the newest turn, already rendered as
 *  markdown, and stays there rather than scrolling down to it. */
export const OpeningSession: StoryObj<OpeningSessionArgs> = {
  args: { fetchMs: 600 },
  argTypes: { fetchMs: { control: { type: 'range', min: 0, max: 3000, step: 100 } } },
  render: (args) => <OpeningSessionExample {...args} />,
}

/** The first session opened on a page that hasn't loaded the markdown renderer,
 *  with a transcript that answers at once. The view holds the transcript back
 *  until the renderer is ready, up to a second, so its replies never show as
 *  raw text first. */
export const OpeningSessionBeforeRenderer: StoryObj<OpeningSessionArgs> = {
  ...OpeningSession,
  args: { fetchMs: 0 },
}

/** An agent session of `turns` turns, each a prompt and a reply narrating 36 calls. */
function agentSession(id: string, task: string, turns: number): ChatMessage[] {
  return Array.from({ length: turns }, (_, n) => [
    makeMessage({ id: `${id}-ask-${n}`, role: 'user', content: `${task} ${n + 1}.` }),
    makeMessage({
      id: `${id}-work-${n}`,
      role: 'assistant',
      content: null,
      parts: [
        ...Array.from({ length: 12 }, (_, step) => [
          {
            kind: 'text' as const,
            text: `Step ${step + 1}: reading what part ${n + 1} logged around the drain.`,
          },
          ...Array.from({ length: 3 }, (_, call) =>
            makeToolCallPart({ name: ['ReadFile', 'GrepSearch', 'Bash'][call], resultLines: 2 }),
          ),
        ]).flat(),
        {
          kind: 'text' as const,
          text: `Part ${n + 1} closes its listener after the drain now, and its test passes.`,
        },
      ],
    }),
  ]).flat()
}

type OpeningLongSessionArgs = { turns: number }

function OpeningLongSessionExample({ turns }: OpeningLongSessionArgs) {
  const sessions = useMemo(
    () => [
      {
        id: 'opening-drain',
        title: 'Listeners that outlive a drain',
        messages: agentSession('opening-drain', 'Fix the listener in part', turns),
      },
      {
        id: 'opening-shards',
        title: 'Flaky shards',
        messages: agentSession('opening-shards', 'Find why shard', turns),
      },
    ],
    [turns],
  )
  const [open, setOpen] = useState<string | null>(null)
  const session = sessions.find((s) => s.id === open)
  return (
    <StoryChat>
      <StoryViewport>
        <div className="flex h-full flex-col">
          <nav
            aria-label="Sessions"
            className="flex shrink-0 gap-1 overflow-x-auto border-b theme-border p-2"
          >
            {sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-current={s.id === open || undefined}
                onClick={() => setOpen(s.id)}
                className="shrink-0 whitespace-nowrap rounded-md px-2 py-1.5 text-start text-sm theme-text theme-hover"
                style={{ fontWeight: s.id === open ? 600 : undefined }}
              >
                {s.title}
              </button>
            ))}
          </nav>
          <div className="min-h-0 min-w-0 flex-1">
            {session && (
              <SessionView
                key={`${session.id}-${turns}`}
                sessionKey={session.id}
                messages={session.messages}
                onSend={async () => true}
                flush
                foldEveryRun
                pinPrompt
                find
                workingIndicator={false}
              />
            )}
          </div>
        </div>
      </StoryViewport>
    </StoryChat>
  )
}

/** Long agent sessions opened from a list. Each opens on a screen of its end, drawn on its own
 *  before the first paint, and the turns above it come in over the next few frames: a reader
 *  who scrolls up at once sees them a frame or two later, and the scrollbar grows as they come,
 *  while the row they are reading stays put. A session short enough to draw at once opens whole. */
export const OpeningLongSession: StoryObj<OpeningLongSessionArgs> = {
  args: { turns: 40 },
  argTypes: { turns: { control: { type: 'range', min: 2, max: 120, step: 1 } } },
  render: (args) => <OpeningLongSessionExample {...args} />,
}

type PickerCommandArgs = { pickerCommand: string }

const PICKER_SESSION = makeLongConversation(30, 'picker-command').messages

function PickerCommandExample({ pickerCommand }: PickerCommandArgs) {
  const [messages, setMessages] = useState(PICKER_SESSION)
  const [picking, setPicking] = useState(false)
  const opensPicker = (content: string) => content.trim() === pickerCommand
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-picker-command"
          messages={messages}
          onSend={(content) => {
            if (opensPicker(content)) {
              setPicking(true)
              return true
            }
            setMessages((current) => [
              ...current,
              makeMessage({ role: 'user', content }),
              makeMessage({ content: 'On it.' }),
            ])
            return true
          }}
          addsToTranscript={(content) => !opensPicker(content)}
          flush
          foldEveryRun
          workingIndicator={false}
          composer={{
            notices: picking && (
              <NoticeCard onDismiss={() => setPicking(false)}>
                Pick a model for this session.
              </NoticeCard>
            ),
          }}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** Scrolled up to an earlier turn, a send returns the view to the newest
 *  message, unless the host says it adds nothing to the transcript: here
 *  pickerCommand opens a picker by the composer, and the view stays put. */
export const PickerCommand: StoryObj<PickerCommandArgs> = {
  args: { pickerCommand: '/model' },
  argTypes: { pickerCommand: { control: 'text' } },
  render: (args) => <PickerCommandExample {...args} />,
}

/** Scrolled back into the first turn, the pin shows that turn's prompt. */
export const PinnedPromptEarlierTurn: StoryObj<PinnedPromptArgs> = {
  ...PinnedPrompt,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText(/Opened the PR/)
    const log = canvasElement.querySelector<HTMLElement>('[role="log"]')
    const second = canvasElement.querySelector<HTMLElement>('[data-prompt="prompt-2"]')
    if (log && second) {
      log.scrollTop +=
        second.getBoundingClientRect().top - log.getBoundingClientRect().top - log.clientHeight / 2
    }
  },
}

type TakeBackArgs = { withPaste: boolean; takeMs: number }

const RUNNING_TURN: ChatMessage[] = [
  makeMessage({
    id: 'take-back-prompt',
    role: 'user',
    content: 'Run the integration tests and fix anything that fails.',
  }),
  makeMessage({
    role: 'assistant',
    content: null,
    parts: [
      {
        kind: 'text',
        text: "I'll run the integration suite first, then look at anything that fails.",
      },
      makeToolCallPart({ command: './scripts/integration-tests.sh', status: 'running' }),
    ],
  }),
]

function heldMessages(withPaste: boolean): ChatMessage[] {
  const paste = makePaste(4, makePasteText(240))
  return [
    makeMessage({
      id: 'held-1',
      role: 'user',
      content: 'Also check the reservations endpoint answers 409 when stock runs out.',
    }),
    withPaste
      ? makeMessage({
          id: 'held-2',
          role: 'user',
          content: `Compare with this run:\n\n${paste.placeholder}`,
          pastes: [paste],
        })
      : makeMessage({ id: 'held-2', role: 'user', content: 'Compare with the last run.' }),
  ]
}

type SendNowArgs = { sendingQueuedNow: boolean; handedOver: boolean }

function SendNowExample({ sendingQueuedNow, handedOver }: SendNowArgs) {
  const [state, setState] = useState<'queued' | 'sending' | 'sent'>('queued')
  const [held] = useState(() => heldMessages(false).slice(0, 1))
  useEffect(() => {
    if (state !== 'sending') return
    const timer = setTimeout(() => setState('sent'), 2_000)
    return () => clearTimeout(timer)
  }, [state])
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-send-now"
          messages={RUNNING_TURN}
          queuedMessages={held}
          queueDelivery="nextStep"
          handedOverMessages={handedOver || state === 'sent' ? held : []}
          canRemoveQueued={() => state === 'queued' && !sendingQueuedNow}
          onSend={() => false}
          composer={{ attachments: false, requireModel: false }}
          onSendQueuedNow={() => setState('sending')}
          sendingQueuedNow={sendingQueuedNow || state === 'sending'}
          sendQueuedNowShortcut="Mod+Enter"
          flush
          foldEveryRun
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  )
}

export const SendNow: StoryObj<SendNowArgs> = {
  args: { sendingQueuedNow: false, handedOver: false },
  argTypes: {
    sendingQueuedNow: { control: 'boolean' },
    handedOver: { control: 'boolean', description: 'Include the message in handedOverMessages' },
  },
  render: (args) => <SendNowExample {...args} />,
}

function TakeBackExample({ withPaste, takeMs }: TakeBackArgs) {
  const [held, setHeld] = useState(() => heldMessages(withPaste))
  const [running, setRunning] = useState(true)
  const recall = {
    available: held.length > 0,
    take: async (): Promise<RecalledMessage[]> => {
      await new Promise((resolve) => setTimeout(resolve, takeMs))
      setHeld([])
      return held.map((m) => ({ text: m.content ?? '', pastes: m.pastes ?? undefined }))
    },
  }
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-take-back"
          messages={RUNNING_TURN}
          queuedMessages={held}
          queueDelivery="nextStep"
          turn={{ running, onStop: () => setRunning(false) }}
          onSend={(content, _ids, _meta, pastes) => {
            setRunning(true)
            setHeld((current) => [
              ...current,
              makeMessage({ role: 'user', content, ...(pastes ? { pastes } : {}) }),
            ])
            return true
          }}
          flush
          foldEveryRun
          workingIndicator={false}
          composer={{ attachments: false, requireModel: false, recall }}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** Messages sent while the agent works wait as dashed bubbles until it reads
 *  them at its next step, with their status said once under the last. Edit
 *  there, or ↑ in the empty composer (its placeholder says so where there is
 *  a keyboard), takes back every one still waiting, as a terminal does: they
 *  leave the transcript and come back to the box to edit, oldest first and
 *  ahead of anything typed there, a saved paste as its card. Escape or Stop
 *  takes them back too before the turn stops. Sent again, they wait again. */
export const TakeBack: StoryObj<TakeBackArgs> = {
  args: { withPaste: true, takeMs: 300 },
  argTypes: {
    withPaste: { control: 'boolean', description: 'The second message carries a saved paste' },
    takeMs: {
      control: { type: 'range', min: 0, max: 3_000, step: 100 },
      description: 'How long the host takes to take them back',
    },
  },
  render: (args) => <TakeBackExample key={String(args.withPaste)} {...args} />,
}

type SendWithImageArgs = { uploadMs: number; fails: boolean; running: boolean }

const PICTURE = makeImageAttachments().slice(0, 1)

function SendWithImageExample({ uploadMs, fails, running }: SendWithImageArgs) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    ...makeLongConversation(6, 'send-with-image').messages,
    ...session,
  ])
  const [draft, setDraft] = useState(true)
  const [unsent, setUnsent] = useState<{ message: ChatMessage; failed: boolean } | null>(null)
  const [percent, setPercent] = useState<number | undefined>(undefined)
  const [replying, setReplying] = useState(running)
  const [store] = useState(makeReplyStore)
  const [tries, setTries] = useState(0)
  const id = useId()

  const reply = useCallback(() => {
    let words = 0
    const timer = setInterval(() => {
      words += 2
      const parts = [{ kind: 'text' as const, text: STREAMED.slice(0, words).join(' ') }]
      const next = makeMessage({ id: `${id}-reply`, content: null, parts })
      if (words < STREAMED.length) {
        store.set(next)
        return
      }
      clearInterval(timer)
      store.set(null)
      setMessages((current) => [...current, { ...next, id: `${id}-replied` }])
      setReplying(false)
    }, 60)
  }, [id, store])

  // biome-ignore lint/correctness/useExhaustiveDependencies: each send and each retry uploads anew
  useEffect(() => {
    if (tries === 0) {
      return
    }
    const began = performance.now()
    const timer = setInterval(() => {
      const sent = Math.min(100, (100 * (performance.now() - began)) / uploadMs)
      const failing = fails && tries === 1
      if (sent < (failing ? 60 : 100)) {
        setPercent(sent)
        return
      }
      clearInterval(timer)
      setPercent(undefined)
      setUnsent((current) => {
        if (current && !failing) {
          setMessages((all) => [...all, current.message])
          setReplying(true)
          reply()
        }
        return current && failing ? { ...current, failed: true } : null
      })
    }, 100)
    return () => clearInterval(timer)
  }, [tries])

  const status: UnsentMessage | undefined = unsent?.failed
    ? { state: 'failed', text: "The image didn't upload, so this message wasn't sent." }
    : running
      ? { state: 'uploading', text: 'Uploading the image' }
      : undefined
  const waiting = unsent ? [unsent.message] : []
  const takeBack = () => {
    setUnsent(null)
    setTries(0)
    setPercent(undefined)
    setDraft(true)
    return Promise.resolve(waiting.map((m) => ({ text: m.content ?? '' })))
  }
  return (
    <StoryChat>
      <StoryViewport>
        <ImageUploadProgress
          percentages={new Map(percent === undefined ? [] : [['img-preview', percent]])}
          label={() => 'Uploading queue-depth.png'}
        >
          <SessionView
            sessionKey="story-send-with-image"
            messages={running ? messages : [...messages, ...waiting]}
            {...(running ? { queuedMessages: waiting } : {})}
            queueDelivery="nextStep"
            streamingStore={store}
            unsent={new Map(unsent && status ? [[unsent.message.id, status]] : [])}
            onRetryUnsent={() => {
              setUnsent((current) => current && { ...current, failed: false })
              setTries((n) => n + 1)
            }}
            turn={{
              running: replying || (!!unsent && !unsent.failed),
              onStop: () => setReplying(false),
            }}
            onSend={(content) => {
              setDraft(false)
              const message = makeMessage({ role: 'user', content, attachments: PICTURE })
              setUnsent({ message, failed: false })
              setTries((n) => n + 1)
              return true
            }}
            flush
            foldEveryRun
            pinPrompt
            workingIndicator={false}
            composer={{
              attachments: false,
              requireModel: false,
              recall: { available: waiting.length > 0, take: takeBack },
              notices: draft && (
                <ComposerImages
                  images={PICTURE.map((a) => ({
                    id: a.id,
                    name: a.filename,
                    src: a.previewUrl ?? '',
                  }))}
                  label="Images to send"
                  removeLabel={(name) => `Remove ${name}`}
                  onRemove={() => setDraft(false)}
                />
              ),
            }}
          />
        </ImageUploadProgress>
      </StoryViewport>
    </StoryChat>
  )
}

/** A message sent while its picture is still uploading shows at once, where the composer held
 *  it: the rows above rise to make room, and the upload goes on over the picture. When it fails,
 *  the message stays and says so, with Retry and Edit; Edit, Stop and Escape put the text and
 *  the picture back in the composer. Sent into a running turn, it waits in the queue. */
export const SendWithImage: StoryObj<SendWithImageArgs> = {
  args: { uploadMs: 2_500, fails: false, running: false },
  argTypes: {
    uploadMs: { control: { type: 'range', min: 0, max: 10_000, step: 250 } },
    fails: { control: 'boolean', description: 'The first upload fails, and a retry succeeds' },
    running: { control: 'boolean', description: 'Sent while a turn runs' },
  },
  render: (args) => <SendWithImageExample key={JSON.stringify(args)} {...args} />,
}

export const ImageDidNotUpload: typeof SendWithImage = {
  ...SendWithImage,
  args: { ...SendWithImage.args, uploadMs: 200, fails: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const box = canvas.getByPlaceholderText('Ask anything')
    await userEvent.type(box, 'The queue looks stuck here. Is it the partition limit?{Enter}')
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Retry' })).toBeVisible())
  },
}

export const ImageDidNotUploadQueued: typeof SendWithImage = {
  ...ImageDidNotUpload,
  args: { ...ImageDidNotUpload.args, running: true },
}

type HandBackArgs = { failMs: number }

const FAILED_PROMPT = 'Rerun the flaky checkout test until it passes twice in a row.'

function HandBackExample({ failMs }: HandBackArgs) {
  const view = useRef<SessionViewHandle>(null)
  const [ended, setEnded] = useState<'failed' | 'stopped' | null>(null)
  const [unread, setUnread] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => {
      setEnded((current) => current ?? 'failed')
      // Still drawn where it was sent, so it waits for an empty box rather than join what is typed,
      // and is let go when the box holds something: ↑ no longer offers it as waiting.
      void view.current?.recall({ ifEmpty: true }).then((took) => {
        if (!took) {
          setUnread(false)
        }
      })
    }, failMs)
    return () => clearTimeout(timer)
  }, [failMs])
  const messages: ChatMessage[] = [
    makeMessage({ id: 'hand-back-prompt', role: 'user', content: FAILED_PROMPT }),
    ...(ended === 'failed'
      ? [
          makeMessage({
            id: 'hand-back-error',
            role: 'assistant',
            content: null,
            parts: [
              {
                kind: 'error' as const,
                text: 'The model provider rejected the request: the allocation ran out.',
              },
            ],
          }),
        ]
      : []),
  ]
  const recall = {
    available: ended !== null && unread,
    take: async (): Promise<RecalledMessage[]> => {
      if (!unread) {
        return []
      }
      setUnread(false)
      // A failed turn leaves it drawn where it was sent; a stop does not.
      return [{ text: FAILED_PROMPT, shown: ended === 'failed' }]
    },
  }
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          ref={view}
          sessionKey="story-hand-back"
          messages={messages}
          turn={{
            running: ended === null,
            onStop: () => {
              setEnded('stopped')
              void view.current?.recall()
            },
          }}
          onSend={() => true}
          flush
          workingIndicator={false}
          composer={{ attachments: false, requireModel: false, recall }}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** A turn that fails before the agent reads its message leaves the message in
 *  the transcript, where it was sent, and the host hands it back to the box
 *  with `recall({ ifEmpty: true })` on the view's handle, as a terminal does,
 *  so it can be sent again rather than read as sent. Typed into meanwhile,
 *  the box keeps what was typed, and the message stays where it was sent.
 *  Stopped first, it comes back with `recall()`, even ahead of what is typed,
 *  since a stop leaves nothing of it in the transcript. */
export const HandBackAfterFailure: StoryObj<HandBackArgs> = {
  args: { failMs: 1_500 },
  argTypes: {
    failMs: {
      control: { type: 'range', min: 0, max: 5_000, step: 250 },
      description: 'How long the turn runs before it fails',
    },
  },
  render: (args) => <HandBackExample key={args.failMs} {...args} />,
}

// Forty turns of sixty commands each, as a long agent session runs.
const longSession: ChatMessage[] = Array.from({ length: 40 }, (_, n) => [
  makeMessage({
    id: `find-ask-${n}`,
    role: 'user',
    content: `Run shard ${n + 1} and tell me what failed.`,
  }),
  makeMessage({
    id: `find-work-${n}`,
    role: 'assistant',
    content: null,
    parts: [
      ...Array.from({ length: 60 }, () => makeToolCallPart({ resultLines: 2 })),
      { kind: 'text', text: `Shard ${n + 1} passed once the flaky wait was retried.` },
    ],
  }),
]).flat()

type FindInLongSessionArgs = { query: string }

/** Find in a long session, of which the view draws the last few turns: it
 *  counts the matches in every turn, reading those it doesn't draw a few at a
 *  time, and draws the turn of the match it shows. Until it has read them all,
 *  the count says more may come. Typed a key at a time, the query is counted
 *  once the reader pauses, and the view goes to its match then. */
export const FindInLongSession: StoryObj<FindInLongSessionArgs> = {
  args: { query: 'Shard 3 passed' },
  argTypes: { query: { control: 'text' } },
  render: () => (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-find-long-session"
          messages={longSession}
          onSend={async () => true}
          flush
          foldEveryRun
          find
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await canvas.findByText(/Shard 40 passed/)
    document.dispatchEvent(new Event(FIND_IN_TRANSCRIPT_EVENT))
    const input = await canvas.findByRole('textbox', { name: 'Find in conversation' })
    await userEvent.type(input, args.query)
  },
}

const WIDE_REPLY = `The reader waits for the daemon before it opens the file:

\`\`\`go
// handshake: the daemon writes the session file only once the exchange that opens the conversation has finished, so read it after
func readSession(ctx context.Context, id string) (*Session, error) {
\tdata, err := os.ReadFile(sessionPath(id)) // the file is written whole and never appended to, so a reader sees the old one or the one after the handshake
\tif err != nil {
\t\treturn nil, err
\t}
\treturn parse(data)
}
\`\`\`

| Run | Result | Shard | Took | Report |
|---|---|---|---|---|
| 48213 | passed | 7 | 41s | https://ci.example.com/runs/48213/coverage/internal/handlers/sessions/reader_waits_for_handshake.html |
`

const wideSession: ChatMessage[] = [
  makeMessage({
    id: 'wide-ask',
    role: 'user',
    content: 'How does the reader know the session file is whole?',
  }),
  makeMessage({ id: 'wide-reply', role: 'assistant', content: WIDE_REPLY }),
  makeMessage({ id: 'wide-ask-2', role: 'user', content: 'Say so where it reads the file.' }),
  makeMessage({
    id: 'wide-edit',
    role: 'assistant',
    content: null,
    parts: [
      {
        kind: 'tool_call',
        id: 'wide-edit-call',
        name: 'EditFile',
        status: 'ok',
        args: JSON.stringify({
          file_path: 'internal/session/reader.go',
          old_string: '\treturn parse(data)',
          new_string:
            '\t// the daemon renames the file into place only once it is whole, so a reader never sees half of it before the handshake\n\treturn parse(data)',
        }),
        result: 'Edited internal/session/reader.go',
      },
      { kind: 'text', text: 'The reader now says why it can read the file whole.' },
    ],
  }),
]

type FindInWideCodeArgs = { match: number }

/** Find on `handshake` in a session whose code, table and diff are wider than the column: each
 *  step scrolls the block it lands in sideways, as far as it takes to show all of the match, back
 *  toward the start of a line as much as on toward its end. */
export const FindInWideCode: StoryObj<FindInWideCodeArgs> = {
  args: { match: 2 },
  argTypes: {
    match: {
      control: { type: 'number', min: 1, max: 4 },
      description:
        'The match Enter steps to: at the start of a line of code, far along another, in the table, in the diff',
    },
  },
  render: () => (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-find-wide-code"
          messages={wideSession}
          onSend={async () => true}
          flush
          find
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await canvas.findByText(/The reader now says/, undefined, { timeout: 10_000 })
    document.dispatchEvent(new Event(FIND_IN_TRANSCRIPT_EVENT))
    const input = await canvas.findByRole('textbox', { name: 'Find in conversation' })
    await userEvent.type(input, 'handshake')
    // Find starts at the first match in view, which the screen's height decides.
    const count = await canvas.findByTestId('transcript-find-count')
    await waitFor(() => expect(count).toHaveTextContent(/^\d of 4$/), { timeout: 10_000 })
    for (let i = 0; i < 4 && !count.textContent?.startsWith(`${args.match} of`); i++) {
      await userEvent.keyboard('{Enter}')
    }
  },
}

// Twenty turns, each several screens tall: a note between every few commands
// keeps them from folding into one run.
const tallTurns: ChatMessage[] = Array.from({ length: 20 }, (_, n) => [
  makeMessage({
    id: `tall-ask-${n}`,
    role: 'user',
    content: `Find why shard ${n + 1} fails.`,
  }),
  makeMessage({
    id: `tall-work-${n}`,
    role: 'assistant',
    content: null,
    parts: Array.from({ length: 30 }, (_, step) => [
      { kind: 'text' as const, text: `Step ${step + 1}: reading what shard ${n + 1} logged.` },
      ...Array.from({ length: 3 }, () => makeToolCallPart({ resultLines: 2 })),
    ]).flat(),
  }),
]).flat()

/** A pinned prompt in a long session whose turns run several screens: a click
 *  goes back to it, and Jump to latest back down, as the view draws and lets
 *  go of turns around it. */
export const PinnedPromptInLongSession: StoryObj = {
  render: () => (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-pinned-prompt-long-session"
          messages={tallTurns}
          onSend={async () => true}
          flush
          pinPrompt
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  ),
}

const compacted: ChatMessage[] = [
  ...tallTurns,
  makeMessage({
    id: 'tall-compaction',
    role: 'user',
    content: '[Conversation summary from automatic compaction]',
    pseudo: 'compaction',
  }),
]

function CompactedMidTurnExample() {
  const [store] = useState(() => {
    const running = makeReplyStore()
    running.set(
      makeMessage({
        id: 'tall-running',
        content: null,
        parts: [
          { kind: 'text', text: 'Reading what shard 21 logged.' },
          makeToolCallPart({ resultLines: 2 }),
          makeToolCallPart({ status: 'running' }),
        ],
      }),
    )
    return running
  })
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-compacted-mid-turn"
          messages={compacted}
          streamingStore={store}
          turn={{ running: true, onStop: () => {} }}
          onSend={async () => true}
          flush
          pinPrompt
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** A long session that compacted partway through the turn still running: the transcript ends in
 *  the compaction, which draws nothing, under the reply streaming in. The end stays still, as
 *  it does after scrolling up and Jump to latest. */
export const CompactedMidTurn: StoryObj = {
  render: () => <CompactedMidTurnExample />,
}

type TextWrittenTurnRunningArgs = { endsIn: 'paragraph' | 'list' }

const WRITTEN: Record<TextWrittenTurnRunningArgs['endsIn'], string> = {
  paragraph:
    "I'll start with the two tests that fail on every run, then look at the one that only times out on a slow runner.",
  list: "I'll take these in order:\n\n- The two tests that fail on every run\n- The one that only times out on a slow runner",
}

function TextWrittenTurnRunningExample({ endsIn }: TextWrittenTurnRunningArgs) {
  const [startedAt] = useState(() => new Date(Date.now() - 22_000).toISOString())
  const [store] = useState(() => {
    const running = makeReplyStore()
    running.set(
      makeMessage({
        id: 'text-written',
        content: null,
        parts: [{ kind: 'text', text: WRITTEN[endsIn] }],
      }),
    )
    return running
  })
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-text-written"
          messages={session}
          streamingStore={store}
          turn={{ running: true, onStop: () => {} }}
          onSend={async () => true}
          flush
          foldEveryRun
          workingIndicator={false}
          composer={{
            attachments: false,
            requireModel: false,
            activity: <ActivityLine word="Percolating" startedAt={startedAt} />,
          }}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** A turn that has written its text and works on without showing anything new yet. The text reads
 *  as finished; the line over the composer says the turn is still running. */
export const TextWrittenTurnRunning: StoryObj<TextWrittenTurnRunningArgs> = {
  args: { endsIn: 'paragraph' },
  argTypes: { endsIn: { control: 'inline-radio', options: ['paragraph', 'list'] } },
  render: (args) => <TextWrittenTurnRunningExample key={args.endsIn} {...args} />,
}

const answeredApprovalReply = [
  'Deleted web-frontend-7d9f. Its deployment is already starting a new pod in its place, which should be serving again in about a minute.',
  'The old pod’s last logs show why it was stuck:',
  '- The readiness check timed out after 30 seconds on every attempt',
  '- Each attempt waited on the session store, which was failing over',
  '- The store finished failing over at 09:42, after the pod had stopped retrying',
  'So the new pod should pass its check now that the store is back. I will read its logs once it is ready and tell you whether it did.',
].join('\n\n')

function AnsweredApprovalExample() {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    ...makeLongConversation(4, 'answered-approval').messages,
    makeMessage({ role: 'user', content: 'The frontend pod is stuck, delete it so it restarts.' }),
    makeMessage({ id: 'held', content: '', parts: [makeApprovalPart()] }),
  ])
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-answered-approval"
          messages={messages}
          onSend={async () => true}
          onApprovalAnswer={(id) =>
            setMessages((current) =>
              current.map((m) =>
                m.id !== 'held'
                  ? m
                  : {
                      ...m,
                      parts: [
                        ...(m.parts ?? []).map((p) =>
                          p.kind === 'approval' && p.id === id
                            ? { ...p, resolved: true, answer: 'Allowed once' }
                            : p,
                        ),
                        { kind: 'text' as const, text: answeredApprovalReply },
                      ],
                    },
              ),
            )
          }
          flush
          foldEveryRun
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** At the end of a long session, what the turn adds as soon as an approval is
 *  answered scrolls into view: the answer hands the turn back, so the click
 *  that sent it doesn't hold the view as a click opening a row does. */
export const AnsweredApproval: StoryObj = {
  render: () => <AnsweredApprovalExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const [allow] = await canvas.findAllByRole('button', { name: /^Yes/ })
    if (allow) {
      await userEvent.click(allow)
    }
    await canvas.findByText(/Deleted web-frontend-7d9f/)
  },
}

const asked: ChatMessage[] = [
  ...makeLongConversation(3, 'asked').messages,
  makeMessage({
    role: 'user',
    content: 'Some of my PRs are failing checks on canary, fix them one at a time.',
  }),
  makeAgentTurn(),
  makeMessage({ content: '', parts: [makeApprovalPart({ kind: 'ask', questions: 2 })] }),
]

/** A question the session waits on, answered on a phone: the composer is held until it is
 *  answered, and while an answer is typed it stops sticking above the keyboard, so the field
 *  and what it answers stay in view. */
export const AnsweringOnAPhone: StoryObj = {
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  render: () => (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-answering-on-a-phone"
          messages={asked}
          onSend={async () => true}
          onApprovalAnswer={() => {}}
          turn={{ running: true, onStop: () => {} }}
          composer={{
            disabled: true,
            placeholder: 'Answer the question to keep going',
            hint: 'The session is paused until you answer',
            activity: <span className="text-xs theme-muted-text">Tasks 2 of 4 done</span>,
          }}
          flush
          foldEveryRun
          pinPrompt
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  ),
}

type PagedHistoryArgs = {
  paged: boolean
  turns: number
  calls: number
  pageItems: number
  delayMs: number
  matchesCalls: boolean
  findReadsStored: boolean
}

/** Whether the host's server finds the query in an item: in what the view shows of it, and with
 *  `calls`, in what a call ran and returned too, which the view folds away. */
function matches(item: HistoryItem | undefined, query: string, calls = false): boolean {
  if (!item) {
    return false
  }
  const text =
    calls && item.kind === 'part' && item.part.kind === 'tool_call'
      ? `${item.part.args}\n${item.part.result ?? ''}`
      : historyItemText(item)
  return text.toLowerCase().includes(query.toLowerCase())
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason)
    })
  })
}

/** A host that opens a long session from its end and keeps the rest on its server, loading a
 *  page at a time after a short delay: the page above as the reader nears the top, the pages
 *  back to an earlier match as find asks, and the start of a reply before copying it. */
function PagedHistoryExample({
  paged,
  turns,
  calls,
  pageItems,
  delayMs,
  matchesCalls,
  findReadsStored,
}: PagedHistoryArgs) {
  const items = useMemo(() => {
    const made = makeAgentHistory(turns, calls)
    // The one place the view shows a file the calls name everywhere, for a search to find
    // through the pages whose matches are all folded away.
    if (matchesCalls) {
      made[0] = { kind: 'prompt', text: 'Run shard 1 and tell me what failed in server.go.' }
    }
    return made
  }, [turns, calls, matchesCalls])
  const pages = Math.ceil(items.length / pageItems)
  // A page's messages keep their identity from one load to the next, as a host's cache keeps them.
  const pageMessages = useMemo(() => {
    const kept = new Map<number, ChatMessage[]>()
    return (page: number) => {
      const messages =
        kept.get(page) ?? historyMessages(items, page * pageItems, (page + 1) * pageItems)
      kept.set(page, messages)
      return messages
    }
  }, [items, pageItems])
  // The first page loaded: the end at first, or all of it for a host that loads it whole.
  const [first, setFirst] = useState(paged ? pages - 1 : 0)
  const firstRef = useRef(first)
  firstRef.current = first
  const [loading, setLoading] = useState(false)
  const messages = useMemo(
    () => Array.from({ length: pages - first }, (_, i) => pageMessages(first + i)).flat(),
    [first, pages, pageMessages],
  )
  const loadTo = useCallback(
    async (page: number, signal?: AbortSignal) => {
      if (page >= firstRef.current) {
        return
      }
      setLoading(true)
      try {
        await wait(delayMs, signal)
        setFirst((f) => Math.min(f, page))
      } finally {
        setLoading(false)
      }
    },
    [delayMs],
  )
  const pageOf = useCallback((item: number) => Math.floor(item / pageItems), [pageItems])
  const findEarlier = useCallback(
    async (query: string, signal: AbortSignal) => {
      const start = firstRef.current * pageItems
      const found = (item: HistoryItem) => matches(item, query, matchesCalls)
      const newest = items.findLastIndex((item, i) => i < start && found(item))
      if (newest === -1) {
        return false
      }
      await loadTo(pageOf(newest), signal)
      return items.some((item, i) => i < pageOf(newest) * pageItems && found(item))
    },
    [items, pageItems, pageOf, loadTo, matchesCalls],
  )
  const loadReply = useCallback(
    async (messageId: string) => {
      const at = Number(messageId.replace('item-', ''))
      let start = at
      while (start > 0 && items[start - 1]?.kind === 'part') {
        start--
      }
      let end = at
      while (items[end]?.kind === 'part') {
        end++
      }
      await loadTo(pageOf(start))
      return items.slice(start, end).map(historyItemText).filter(Boolean).join('\n\n')
    },
    [items, pageOf, loadTo],
  )
  // The prompt of the turn the first item loaded is in, while it is on a page not loaded.
  const startItem = first * pageItems
  const prompt =
    items[startItem]?.kind === 'prompt'
      ? undefined
      : items.findLast((item, i) => i < startItem && item.kind === 'prompt')
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-paged-history"
          messages={messages}
          onSend={async () => true}
          flush
          foldEveryRun
          find
          findReadsStored={findReadsStored}
          pinPrompt
          workingIndicator={false}
          {...(paged
            ? {
                onReachStart: first > 0 ? () => void loadTo(first - 1) : undefined,
                loadingStart: loading,
                earlierPrompt: prompt ? historyItemText(prompt) : undefined,
                loadReply,
                findEarlier,
              }
            : {})}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** A long session opened from its end, as a host that loads it a page at a time does. Scrolled
 *  up, the page above arrives after a short delay and the row in view stays where it is; a reply
 *  a page starts in the middle of reads as one, its run of calls folded once. Find counts what is
 *  loaded and says more may match until the host has loaded the pages back to each earlier match,
 *  and stepping back past the earliest waits for the next. Unpaged, the host gives it all at once.
 *  With `matchesCalls`, the host's server also matches what calls ran and returned, which the view
 *  folds away: find asks again while what loaded shows no match, so `server.go` finds the first
 *  prompt, and `partition` ends at "No results". With `findReadsStored`, find reads out of sight
 *  only the messages whose stored text holds the query: `Shard 3 passed` reads one turn's reply
 *  rather than all of them, and `Searched for` (a folded run's line) counts only the runs drawn. */
export const PagedHistory: StoryObj<PagedHistoryArgs> = {
  args: {
    paged: true,
    turns: 100,
    calls: 40,
    pageItems: 400,
    delayMs: 600,
    matchesCalls: false,
    findReadsStored: false,
  },
  argTypes: {
    paged: { control: 'boolean', description: 'Load a page at a time, or all of it at once' },
    matchesCalls: {
      control: 'boolean',
      description: 'The server also matches what calls ran and returned, which the view folds away',
    },
    findReadsStored: {
      control: 'boolean',
      description: 'Find reads out of sight only the messages whose stored text holds the query',
    },
    turns: { control: { type: 'range', min: 2, max: 200, step: 1 } },
    calls: { control: { type: 'range', min: 1, max: 100, step: 1 } },
    pageItems: {
      control: { type: 'range', min: 20, max: 1000, step: 20 },
      description: 'Prompts and parts on each page',
    },
    delayMs: {
      control: { type: 'range', min: 0, max: 3000, step: 100 },
      description: 'How long the host takes to load a page',
    },
  },
  render: (args) => <PagedHistoryExample key={JSON.stringify(args)} {...args} />,
}

type LongTurnArgs = { calls: number }

/** A session whose last turn made hundreds of calls, narrated as it went, with some code. */
function longTurn(calls: number): ChatMessage[] {
  const parts: NonNullable<ChatMessage['parts']> = []
  for (let i = 1; i <= calls; i++) {
    if (i % 4 === 1) {
      parts.push({
        kind: 'text',
        text:
          i % 40 === 1
            ? `Checked ${i - 1} files so far. The listener closes here:\n\n\`\`\`go\nfunc (s *Server) Shutdown(ctx context.Context) error {\n\ts.draining.Store(true)\n\treturn s.listener.Close()\n}\n\`\`\``
            : `Checked ${i - 1} files so far.`,
      })
    }
    parts.push(
      makeToolCallPart({ name: ['ReadFile', 'GrepSearch', 'Bash'][i % 3], resultLines: 2 }),
    )
  }
  parts.push({ kind: 'text', text: 'Every listener now closes after the drain.' })
  return [
    ...historyMessages(makeAgentHistory(3, 24), 0, Number.POSITIVE_INFINITY),
    makeMessage({
      id: 'long-ask',
      role: 'user',
      content: 'Find every listener that outlives a drain.',
    }),
    makeMessage({ id: 'long-work', role: 'assistant', content: null, parts }),
  ]
}

/** A turn of hundreds of calls is drawn in slices near the view: opening the session draws its
 *  end, and scrolling up draws the rest as the reader reaches it, while the row in view stays
 *  put. Its runs fold once across slices, the prompt pins over any of them, find reaches all of
 *  it, and Copy under its end takes the whole reply. */
export const LongTurn: StoryObj<LongTurnArgs> = {
  args: { calls: 880 },
  argTypes: { calls: { control: { type: 'range', min: 10, max: 2000, step: 10 } } },
  render: ({ calls }) => (
    <StoryChat>
      <StoryViewport>
        <SessionView
          key={calls}
          sessionKey="story-long-turn"
          messages={longTurn(calls)}
          onSend={async () => true}
          flush
          foldEveryRun
          find
          pinPrompt
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  ),
}

// The end of a session whose first page starts in the middle of the second turn's reply.
const loadedEnd = historyMessages(makeAgentHistory(8, 24), 30, 1000)

type LoadingEarlierArgs = { loadingStart: boolean }

/** While the page above loads, a row of a fixed height stands for it above the first message,
 *  named for assistive technology. */
export const LoadingEarlier: StoryObj<LoadingEarlierArgs> = {
  args: { loadingStart: true },
  argTypes: { loadingStart: { control: 'boolean' } },
  render: ({ loadingStart }) => (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-loading-earlier"
          messages={loadedEnd}
          onSend={async () => true}
          flush
          foldEveryRun
          workingIndicator={false}
          loadingStart={loadingStart}
        />
      </StoryViewport>
    </StoryChat>
  ),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText(/Shard 8 passed/)
    canvasElement.querySelector('[role="log"]')?.scrollTo({ top: 0 })
  },
}

type RunningReplyHistoryArgs = { calls: number; pageItems: number; delayMs: number }

const narratedPrompt = 'Find every listener that outlives a drain.'

/** One turn of `calls` calls narrated as it went, as the items a server pages it by. */
function narratedTurn(calls: number): HistoryItem[] {
  const items: HistoryItem[] = [{ kind: 'prompt', text: narratedPrompt }]
  for (let i = 1; i <= calls; i++) {
    if (i % 4 === 1) {
      items.push({ kind: 'part', part: { kind: 'text', text: `Checked ${i - 1} files so far.` } })
    }
    const part = makeToolCallPart({
      name: ['ReadFile', 'GrepSearch', 'Bash'][i % 3],
      resultLines: 2,
    })
    items.push({ kind: 'part', part: { ...part, id: `call-${items.length}` } })
  }
  return items
}

/** The items [from, to) of the page `page` counted from the end of `length` items, 0 the last. */
function pageFromEnd(length: number, size: number, page: number): [number, number] {
  return [Math.max(0, length - (page + 1) * size), length - page * size]
}

/** A host whose session is in a turn still running, opened from its end and loaded a page at a
 *  time after a short delay. Its reply is longer than a page, so at first the reply being written
 *  is all the host gives the list, and the host gives the prompt's text for the pin until the page
 *  holding the prompt loads. */
function RunningReplyHistoryExample({ calls, pageItems, delayMs }: RunningReplyHistoryArgs) {
  const items = useMemo(() => narratedTurn(calls), [calls])
  const pages = Math.ceil(items.length / pageItems)
  // A page's messages keep their identity from one load to the next, as a host's cache keeps them.
  const pageMessages = useMemo(() => {
    const kept = new Map<number, ChatMessage[]>()
    return (page: number) => {
      const messages =
        kept.get(page) ?? historyMessages(items, ...pageFromEnd(items.length, pageItems, page))
      kept.set(page, messages)
      return messages
    }
  }, [items, pageItems])
  // The pages loaded above the one the reply being written ends on.
  const [above, setAbove] = useState(0)
  const [loading, setLoading] = useState(false)
  const reply = pageMessages(0).at(-1) ?? null
  const messages = useMemo(
    () => [
      ...Array.from({ length: above }, (_, i) => pageMessages(above - i)).flat(),
      ...pageMessages(0).slice(0, -1),
    ],
    [above, pageMessages],
  )
  const loadAbove = useCallback(async () => {
    setLoading(true)
    await wait(delayMs)
    setAbove((n) => n + 1)
    setLoading(false)
  }, [delayMs])
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-running-reply-history"
          messages={messages}
          streamingMessage={reply}
          turn={{ running: true, onStop: () => {} }}
          onSend={async () => true}
          flush
          foldEveryRun
          pinPrompt
          workingIndicator={false}
          earlierPrompt={above < pages - 1 ? narratedPrompt : undefined}
          onReachStart={above < pages - 1 ? () => void loadAbove() : undefined}
          loadingStart={loading}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** A turn still running whose reply is longer than the page a host opens a session on: the
 *  reply being written is all the list holds at first, with its prompt pinned above it. Scrolled
 *  near its top, the list asks for the page above and says it is loading, in view for a reader
 *  already at the top, and the reply stays where it was as the page arrives. The page reads on into the reply with no room or
 *  actions between them, its last run of calls folded with the reply's first. */
export const RunningReplyHistory: StoryObj<RunningReplyHistoryArgs> = {
  args: { calls: 600, pageItems: 200, delayMs: 1500 },
  argTypes: {
    calls: { control: { type: 'range', min: 50, max: 1000, step: 10 } },
    pageItems: {
      control: { type: 'range', min: 20, max: 400, step: 20 },
      description: 'Prompts and parts on each page',
    },
    delayMs: {
      control: { type: 'range', min: 0, max: 5000, step: 100 },
      description: 'How long the host takes to load a page',
    },
  },
  render: (args) => <RunningReplyHistoryExample key={JSON.stringify(args)} {...args} />,
}

// One reply of 24 calls, split by its host where a page starts after its tenth.
const splitHistory = makeAgentHistory(1, 24)

type SplitReplyArgs = { continues: boolean }

/** A reply its host split in two where a page of history starts. Continuing, the two read as
 *  one: no room between them, its calls folded in one run, and one copy for all of it. */
export const SplitReply: StoryObj<SplitReplyArgs> = {
  args: { continues: true },
  argTypes: {
    continues: { control: 'boolean', description: 'The second message continues the first' },
  },
  render: ({ continues }) => {
    const [head, ...tail] = historyMessages(splitHistory, 11, 100)
    const messages = [
      ...historyMessages(splitHistory, 0, 11),
      ...(head ? [{ ...head, continues }] : []),
      ...tail,
    ]
    return (
      <StoryChat>
        <StoryViewport>
          <SessionView
            sessionKey="story-split-reply"
            messages={messages}
            onSend={async () => true}
            flush
            foldEveryRun
            workingIndicator={false}
          />
        </StoryViewport>
      </StoryChat>
    )
  },
}

type EarlierPromptArgs = { earlierPrompt: string }

/** The end of a session whose first page starts in the middle of a turn: the prompt that
 *  opened it is not loaded, and the host gives its text for the pin. */
export const EarlierPrompt: StoryObj<EarlierPromptArgs> = {
  args: { earlierPrompt: 'Run shard 2 and tell me what failed.' },
  argTypes: { earlierPrompt: { control: 'text' } },
  render: ({ earlierPrompt }) => (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-earlier-prompt"
          messages={loadedEnd}
          onSend={async () => true}
          flush
          foldEveryRun
          pinPrompt
          workingIndicator={false}
          earlierPrompt={earlierPrompt}
        />
      </StoryViewport>
    </StoryChat>
  ),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText(/Shard 8 passed/)
    canvasElement.querySelector('[role="log"]')?.scrollTo({ top: 60 })
  },
}

const withActions: ChatMessage[] = [
  makeMessage({
    id: 'actions-prompt-1',
    role: 'user',
    content: 'Restart the build agents one at a time, and stop if one fails.',
  }),
  makeMessage({
    id: 'actions-ran',
    role: 'assistant',
    content: null,
    parts: [
      makeToolCallPart({ command: 'systemctl restart build-agent@1', resultLines: 2 }),
      makeToolCallPart({ command: 'systemctl restart build-agent@2', status: 'error' }),
    ],
  }),
  makeMessage({ id: 'actions-prompt-2', role: 'user', content: 'Why did the second one fail?' }),
  makeAgentTurn(),
]

type MessageActionsArgs = { busy: boolean }

function MessageActionsExample({ busy }: MessageActionsArgs) {
  const [picked, setPicked] = useState<ChatMessage | null>(null)
  const messageActions = useCallback(
    (message: ChatMessage): MessageAction[] => [
      {
        label: message.role === 'user' ? 'Branch and edit this message' : 'Branch from this reply',
        icon: <BranchIcon />,
        disabled: busy,
        onClick: () => setPicked(message),
      },
    ],
    [busy],
  )
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-message-actions"
          messages={withActions}
          onSend={async () => true}
          flush
          foldEveryRun
          workingIndicator={false}
          messageActions={messageActions}
          composer={{
            notices: picked && (
              <NoticeCard onDismiss={() => setPicked(null)}>
                Branched from the {picked.role === 'user' ? 'prompt' : 'reply'} {picked.id}.
              </NoticeCard>
            ),
          }}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** A host's own buttons beside the view's: under every reply, even one that only ran tools and
 *  has nothing to copy, and on hover beside a prompt's Copy. `busy` holds them while one runs. */
export const MessageActions: StoryObj<MessageActionsArgs> = {
  args: { busy: false },
  argTypes: { busy: { control: 'boolean', description: "The host's action is running" } },
  render: (args) => <MessageActionsExample {...args} />,
  play: async ({ canvasElement }) => {
    const replies = await within(canvasElement).findAllByRole('button', {
      name: 'Branch from this reply',
    })
    await expect(replies).toHaveLength(2)
  },
}

type StreamingReplyArgs = { streamingStore: boolean; durationMs: number }

const STREAMED = REPORT.split(' ')

function StreamingReplyExample({ streamingStore, durationMs }: StreamingReplyArgs) {
  const [store] = useState(makeReplyStore)
  const [reply, setReply] = useState<ChatMessage | null>(null)
  useEffect(() => {
    let words = 0
    const timer = setInterval(
      () => {
        words = Math.min(STREAMED.length, words + 3)
        const next = makeMessage({
          id: 'streaming-reply',
          content: null,
          parts: [{ kind: 'text', text: STREAMED.slice(0, words).join(' ') }],
        })
        if (streamingStore) {
          store.set(next)
        } else {
          setReply(next)
        }
        if (words >= STREAMED.length) {
          clearInterval(timer)
        }
      },
      Math.max(16, (durationMs * 3) / STREAMED.length),
    )
    return () => clearInterval(timer)
  }, [store, streamingStore, durationMs])
  return (
    <StoryChat>
      <StoryViewport>
        <SessionView
          sessionKey="story-streaming-reply"
          messages={session.slice(0, 3)}
          {...(streamingStore ? { streamingStore: store } : { streamingMessage: reply })}
          turn={{ running: true, onStop: () => {} }}
          onSend={async () => true}
          flush
          foldEveryRun
          find
          pinPrompt
          workingIndicator={false}
        />
      </StoryViewport>
    </StoryChat>
  )
}

/** A reply streaming in a few words at a time. A host that holds it outside React hands the view
 *  a store of it: each frame draws the reply's row alone, and find, the pinned prompt and following
 *  the bottom see it as they see a reply passed as `streamingMessage`. */
export const StreamingReply: StoryObj<StreamingReplyArgs> = {
  args: { streamingStore: true, durationMs: 20_000 },
  argTypes: {
    streamingStore: {
      control: 'boolean',
      description: 'Hands the view a store of the reply, rather than the reply with each frame',
    },
    durationMs: { control: { type: 'range', min: 2000, max: 60_000, step: 1000 } },
  },
  render: (args) => <StreamingReplyExample key={JSON.stringify(args)} {...args} />,
}
