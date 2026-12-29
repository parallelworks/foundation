import type { Meta, StoryObj } from '@storybook/react-vite'
import { useMemo, useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import {
  makeAttachments,
  makeImageAttachments,
  makeMessage,
  makePaste,
  makePasteText,
  makeStaticAdapter,
  makeToolCallPart,
  StoryChat,
  StoryViewport,
  useStreamedText,
} from '../stories/harness'
import type { ChatMessage } from '../types'
import { NoticeCard } from '../ui/Notice'
import ChatInput from './ChatInput'
import ChatMessageList from './ChatMessageList'

const meta: Meta = {
  title: 'Chat/Message list',
  component: ChatMessageList,
  parameters: { layout: 'fullscreen' },
}

export default meta

const CONFIG = `partitions:
  - name: compute
    nodes: 12
  - name: gpu
    nodes: 4`

const log = makePaste(1, makePasteText(412))
const config = makePaste(2, CONFIG, { inline: true })

const sent: ChatMessage[] = [
  makeMessage({
    role: 'user',
    content: `Why does the build fail?\n\n${log.placeholder}\n\nIt ran with this config:\n\n${config.placeholder}`,
    pastes: [log, config],
  }),
  makeMessage({
    role: 'assistant',
    content:
      'The log stops at step 380, where the gpu partition asks for more nodes than the config gives it.',
  }),
]

const QUEUED = [
  'Then retry the build on compute only.',
  'And post the new log when it finishes.',
  'Keep the gpu partition as it is.',
]

function MessageList(props: Partial<Parameters<typeof ChatMessageList>[0]>) {
  return (
    <StoryChat>
      <StoryViewport>
        <div className="flex h-full flex-col bg-(--theme-panel-bg)">
          <ChatMessageList messages={sent} allMessages={sent} {...props} />
        </div>
      </StoryViewport>
    </StoryChat>
  )
}

// The log went as its file, so it shows as a card; the config went inline, so
// it shows as its text.
export const Pastes: StoryObj = {
  render: () => <MessageList />,
}

// Messages queued behind a running turn. The host has already handed the
// oldest handedOver of them to the running turn, so those say so and cannot be
// removed. delivery says when the rest reach the model: after the reply (the
// chat provider) or between the agent's steps (a steering host). edit is a host
// that takes them back into the composer: each run says its status once, and
// Edit on the last line replaces Remove on each. sendNow is a steering host that
// can hand what waits for the next step to the turn at once.
export const QueuedMessages: StoryObj<{
  queued: number
  handedOver: number
  delivery: 'afterReply' | 'nextStep'
  edit: boolean
  sendNow: boolean
  sendingQueuedNow: boolean
  awaitingReceipt: boolean
  sendNowShortcut: string
}> = {
  args: {
    queued: 2,
    handedOver: 1,
    delivery: 'nextStep',
    edit: false,
    sendNow: false,
    sendingQueuedNow: false,
    awaitingReceipt: false,
    sendNowShortcut: 'Mod+Enter',
  },
  argTypes: {
    queued: { control: { type: 'range', min: 0, max: QUEUED.length } },
    handedOver: {
      control: { type: 'range', min: 0, max: QUEUED.length },
      description: 'Messages in handedOverMessages',
    },
    awaitingReceipt: {
      control: 'boolean',
      description: 'The first waiting message cannot be taken back yet',
    },
    delivery: { control: 'inline-radio', options: ['afterReply', 'nextStep'] },
    edit: { control: 'boolean', description: 'The host sets onEditQueued' },
    sendNow: { control: 'boolean', description: 'The host sets onSendQueuedNow' },
    sendingQueuedNow: {
      control: 'boolean',
      description: 'Send only the first waiting message now',
    },
    sendNowShortcut: {
      control: 'text',
      description: 'sendQueuedNowShortcut, shown as keycaps in the tooltip',
    },
  },
  render: ({
    queued,
    handedOver,
    delivery,
    edit,
    sendNow,
    sendingQueuedNow,
    awaitingReceipt,
    sendNowShortcut,
  }) => {
    const messages = QUEUED.slice(0, queued).map((content, i) =>
      makeMessage({ id: `queued-${i + 1}`, role: 'user', content }),
    )
    const taken = messages.slice(0, handedOver)
    const sending =
      sendingQueuedNow && new Set(messages.slice(handedOver, handedOver + 1).map((m) => m.id))
    return (
      <MessageList
        isStreaming
        queuedMessages={messages}
        onRemoveQueued={(id) => console.info('[remove queued]', id)}
        handedOverMessages={taken}
        canRemoveQueued={(id) => !awaitingReceipt || messages[handedOver]?.id !== id}
        queueDelivery={delivery}
        onEditQueued={edit ? () => console.info('[edit queued]') : undefined}
        onSendQueuedNow={sendNow ? () => console.info('[send queued now]') : undefined}
        sendingQueuedNow={sending}
        sendQueuedNowShortcut={sendNowShortcut || undefined}
      />
    )
  },
}

export const SendingQueuedNow: typeof QueuedMessages = {
  ...QueuedMessages,
  args: { ...QueuedMessages.args, sendNow: true, sendingQueuedNow: true },
}

export const SendingBeforeReceipt: typeof QueuedMessages = {
  ...SendingQueuedNow,
  args: { ...SendingQueuedNow.args, awaitingReceipt: true, edit: true },
}

export const QueuedWhileSending: typeof QueuedMessages = {
  ...SendingQueuedNow,
  args: { ...SendingQueuedNow.args, queued: 3, edit: true },
}

const REPLY = Array.from(
  { length: 40 },
  (_, i) =>
    `Step ${i + 1} of the build asks the gpu partition for more nodes than the config gives it, so the scheduler holds the job until the request fits.`,
).join(' ')

function SendWhileReplyingList() {
  const { text } = useStreamedText(REPLY, 30_000)
  const [queued, setQueued] = useState<ChatMessage[]>([])
  const send = () =>
    setQueued((current) => [
      ...current,
      makeMessage({
        id: `sent-${current.length + 1}`,
        role: 'user',
        content: 'The sidebar is blank here [Image #1]',
        attachments: makeImageAttachments().slice(0, 1),
      }),
    ])
  return (
    <MessageList
      isStreaming
      streamingMessage={makeMessage({ id: 'reply', role: 'assistant', content: text })}
      queuedMessages={queued}
      queueDelivery="nextStep"
      inputElement={
        <div className="flex justify-end border-t theme-border bg-(--theme-panel-bg) p-3">
          <button type="button" onClick={send} className="rounded-lg border theme-border px-3 py-1">
            Send with a picture
          </button>
        </div>
      }
    />
  )
}

// A message sent while a reply is still coming in. A reader at the bottom keeps
// it in view, picture and all, and it stays put as the reply grows above it.
export const SendWhileReplying: StoryObj = {
  render: () => <SendWhileReplyingList />,
}

type FailedFirstSendStoryArgs = { answerMs: number }

function FailedFirstSendList({ answerMs }: FailedFirstSendStoryArgs) {
  const [shown, setShown] = useState<ChatMessage[]>([])
  const [failed, setFailed] = useState(false)
  const send = async (content: string) => {
    setFailed(false)
    setShown([makeMessage({ id: 'first', role: 'user', content })])
    await new Promise((resolve) => setTimeout(resolve, answerMs))
    setShown([])
    setFailed(true)
    return false
  }
  return (
    <MessageList
      messages={shown}
      allMessages={shown}
      inputElement={
        <ChatInput
          onSend={send}
          conversationId="conv-failed-first-send"
          notices={
            failed ? <NoticeCard tone="danger">The message could not be sent.</NoticeCard> : null
          }
        />
      }
    />
  )
}

// The first message of a conversation shows as it is sent, and goes when the
// host answers false, leaving the list empty again. Its text returns to the
// box under the error, as it does for a later message. The play sends one.
export const FailedFirstSend: StoryObj<FailedFirstSendStoryArgs> = {
  args: { answerMs: 600 },
  argTypes: {
    answerMs: {
      control: { type: 'range', min: 0, max: 3_000, step: 100 },
      description: 'How long the host takes to answer false',
    },
  },
  render: (args) => <FailedFirstSendList {...args} />,
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByPlaceholderText('Ask anything')
    await userEvent.clear(box)
    await userEvent.type(box, 'Start the build on compute only{Enter}')
    await waitFor(() => expect(box).toHaveValue('Start the build on compute only'))
  },
}

const LINK =
  'https://example.com/organization/repository/tree/main/examples/structured_mesh_solver_parameter_sweep'

const longUrls: ChatMessage[] = [
  makeMessage({
    role: 'user',
    content: `Build the workflow to match this one:\n${LINK}\n\nSo it can feed a parameter sweep later.`,
  }),
  makeMessage({
    role: 'assistant',
    content: `The example at ${LINK} reads its inputs from one file, so a sweep only has to rewrite that file.`,
  }),
]

// A URL is a link in the reader's bubble as in the reply, opening in a new
// tab. It has nowhere to wrap, so it breaks inside the bubble rather than
// running past its edge.
export const LongUrls: StoryObj = {
  render: () => <MessageList messages={longUrls} allMessages={longUrls} />,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(
        within(canvasElement)
          .getAllByRole('link')
          .map((a) => a.getAttribute('href')),
      ).toEqual([LINK, LINK]),
    )
  },
}

const LONG_REPLY = Array.from(
  { length: 12 },
  (_, i) =>
    `${i + 1}. **Cause ${i + 1}.** The request names a size or region the account cannot use, so the provider refuses it before a node starts.`,
).join('\n\n')

const longReplies: ChatMessage[] = [
  makeMessage({ role: 'user', content: 'Why do clusters fail to start?' }),
  makeMessage({ role: 'assistant', content: LONG_REPLY }),
  makeMessage({ role: 'user', content: 'And why do they fail to stop?' }),
  makeMessage({ role: 'assistant', content: LONG_REPLY }),
]

// An older long reply folds behind Show more; the latest stays open, so the
// thread, scrolled to its end, ends on the answer's last line.
export const LongReplies: StoryObj = {
  render: () => <MessageList messages={longReplies} allMessages={longReplies} />,
}

const agentSession: ChatMessage[] = Array.from({ length: 40 }, (_, n) => [
  makeMessage({
    id: `ask-${n}`,
    role: 'user',
    content: `Run shard ${n + 1} and tell me what failed.`,
  }),
  makeMessage({
    id: `work-${n}`,
    role: 'assistant',
    content: null,
    parts: [
      ...Array.from({ length: 60 }, () => makeToolCallPart({ resultLines: 2 })),
      { kind: 'text', text: `Shard ${n + 1} passed once the flaky wait was retried.` },
    ],
  }),
]).flat()

// Forty turns of sixty tool calls each: the list draws the last few turns,
// then the turns near the view as you scroll, and lets go of those a few
// screens behind. Whole draws every turn at once.
export const LongAgentSession: StoryObj<{ whole: boolean }> = {
  args: { whole: false },
  render: ({ whole }) => (
    <MessageList messages={agentSession} allMessages={agentSession} foldEveryRun whole={whole} />
  ),
}

const reasoned: ChatMessage[] = [
  makeMessage({ role: 'user', content: 'Which partition should the sweep run on?' }),
  makeMessage({
    role: 'assistant',
    content: 'Run it on **compute**: the sweep is CPU-bound and gpu has only four nodes.',
    reasoning:
      'The sweep solves one mesh per point with no GPU kernels.\n\nCompute has 12 idle nodes; gpu has 4, all busy. Compute it is.',
    reasoningDuration: 4200,
  }),
]

// A finished reply's reasoning folds under its "Thought for" line and opens
// in place, above the answer. The play opens it; Thread / Live reasoning
// shows it streaming.
export const ReasoningOpened: StoryObj<{ open: boolean }> = {
  args: { open: true },
  render: () => <MessageList messages={reasoned} allMessages={reasoned} />,
  play: async ({ canvasElement, args }) => {
    if (args.open) {
      canvasElement.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click()
    }
  },
}

const commands: ChatMessage[] = [
  makeMessage({
    role: 'user',
    content: '/goal the retry suite passes',
    commandAnswer: { text: 'Goal set: the retry suite passes' },
  }),
  makeMessage({
    role: 'assistant',
    content: 'The second retry fires before its backoff. Fixing the delay now.',
  }),
  makeMessage({
    role: 'user',
    content: '/plan',
    commandAnswer: {
      text: '/Users/demo/development/core/plans/retry.md',
      document: '## Plan\n\n1. Apply the backoff once per attempt.\n2. Rerun the retry suite.',
    },
  }),
  makeMessage({
    role: 'user',
    content: '/compact',
    commandAnswer: {
      text: 'Compacted',
      detail:
        '# Conversation summary\n\n## Purpose\nFix the flaky retry test.\n\n## Findings\n- The backoff is applied twice on the second attempt.\n\n## Next\n- Apply the backoff once per attempt, then rerun the retry suite.',
    },
  }),
  makeMessage({
    role: 'user',
    content: '/review high src/retry',
    commandAnswer: {
      text: 'Activated project skill · its shell commands and allowed tools stay off until you run /skills trust review',
    },
  }),
  makeMessage({
    role: 'user',
    content: '/goal the retry suite passes on every runner',
    author: { id: 'u-2', username: 'priya', name: 'Priya Raman' },
    commandAnswer: { text: 'Goal set: the retry suite passes on every runner' },
  }),
]

// A command the person ran keeps its answer under their message, as a
// terminal draws it, instead of a reply; a plan it showed sits in a box. The
// answer hangs from the message's end for the reader's own, and from its
// start, past the avatar, for someone else's.
export const CommandAnswers: StoryObj = {
  render: () => (
    <MessageList messages={commands} allMessages={commands} showAuthor currentUsername="demo" />
  ),
}

const failed: ChatMessage[] = [
  makeMessage({ role: 'user', content: 'Summarize the last build log.' }),
  makeMessage({
    role: 'assistant',
    content: '',
    error: 'The provider returned 429 Too Many Requests. Try again in a minute.',
  }),
]

// A reply that failed, in the theme's error tone, with retry when the host
// passes onRetryMessage.
export const FailedReply: StoryObj<{ retry: boolean }> = {
  args: { retry: true },
  render: ({ retry }) => (
    <MessageList
      messages={failed}
      allMessages={failed}
      {...(retry ? { onRetryMessage: () => {} } : {})}
    />
  ),
}

// A message the service refused until a limit resets says when to try again,
// with the exact time on hover, and stops saying it once that time passes.
function UntilResetExample({ hours, retry }: { hours: number; retry: boolean }) {
  const messages = useMemo(
    () => [
      makeMessage({
        role: 'user',
        content: 'Summarize the last build log.',
        error: 'The usage limit has been reached',
        retryAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
      }),
    ],
    [hours],
  )
  return (
    <MessageList
      messages={messages}
      allMessages={messages}
      {...(retry ? { onRetryMessage: () => {} } : {})}
    />
  )
}

export const FailedUntilReset: StoryObj<{ hours: number; retry: boolean }> = {
  args: { hours: 3, retry: true },
  argTypes: { hours: { control: { type: 'number', min: -1, step: 0.5 } } },
  render: (args) => <UntilResetExample {...args} />,
}

type AttachmentsStoryArgs = { preview: boolean }

function AttachmentsExample({ preview }: AttachmentsStoryArgs) {
  const adapter = useMemo(
    () => makeStaticAdapter({ attachments: true, previewAttachments: preview }),
    [preview],
  )
  const messages = [
    makeMessage({
      role: 'user',
      content: 'Here is the dashboard and the report. What stands out?',
      attachments: makeAttachments(),
    }),
    makeMessage({
      role: 'assistant',
      content: 'The gpu partition sat idle for most of the quarter while compute queued.',
    }),
  ]
  return (
    <StoryChat adapter={adapter}>
      <StoryViewport>
        <div className="flex h-full flex-col bg-(--theme-panel-bg)">
          <ChatMessageList messages={messages} allMessages={messages} />
        </div>
      </StoryViewport>
    </StoryChat>
  )
}

// Files sent with a message: pictures as thumbnails and the rest as chips, each
// a link to its download. With `preview` the host takes a plain click and opens
// the file in its own viewer; a modified click still opens the link.
export const Attachments: StoryObj<AttachmentsStoryArgs> = {
  args: { preview: false },
  argTypes: {
    preview: { control: 'boolean', description: 'The host previews attachments (onOpen)' },
  },
  render: ({ preview }) => <AttachmentsExample preview={preview} key={String(preview)} />,
}

function ImagesExample({ previewSize }: { previewSize: boolean }) {
  const adapter = useMemo(() => makeStaticAdapter({ attachments: true }), [])
  const messages = [
    makeMessage({
      role: 'user',
      content: 'These are from this morning. Why is the queue so deep?',
      attachments: makeImageAttachments().map(({ previewWidth, previewHeight, ...attachment }) =>
        previewSize && previewWidth && previewHeight
          ? { ...attachment, previewWidth, previewHeight }
          : attachment,
      ),
    }),
  ]
  return (
    <StoryChat adapter={adapter}>
      <StoryViewport>
        <div className="flex h-full flex-col bg-(--theme-panel-bg)">
          <ChatMessageList messages={messages} allMessages={messages} />
        </div>
      </StoryViewport>
    </StoryChat>
  )
}

// Pictures sent with a message, the first with an inline preview its thumbnail
// shows. A plain click opens one larger in the page, where the arrow keys step
// through the rest; a modified click still opens the link. With `previewSize`
// the host says how large the preview is, and its thumbnail holds that room
// before the preview has loaded.
export const Images: StoryObj<{ previewSize: boolean }> = {
  args: { previewSize: true },
  argTypes: {
    previewSize: {
      control: 'boolean',
      description: "The host gives the preview's size (previewWidth, previewHeight)",
    },
  },
  render: ({ previewSize }) => (
    <ImagesExample previewSize={previewSize} key={String(previewSize)} />
  ),
}
