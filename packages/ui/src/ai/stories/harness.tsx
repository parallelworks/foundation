// Parameterized mock builders for the Storybook workshop. Every story drives
// these through Storybook args so polish work can be exercised against any
// state without a backend; new features add a factory (or a factory knob)
// here and a story that calls it. See ../../../README.md#developing-stories-and-tests.
import type { ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ChatAdapter, ChatToolOption, StreamHandlers } from '../adapter/types'
import { ChatProvider, type ChatProviderProps } from '../core/ChatProvider'
import type { ChatLinkProps, ChatUIConfig } from '../core/config'
import type { ComposerPastes, PasteUploadResult } from '../core/pasteCards'
import { countLines, utf8Bytes } from '../core/pastes'
import type {
  Allocation,
  ApprovalPart,
  ApprovalQuestion,
  ApprovalQuestionAnswer,
  ApprovalSubject,
  AttachmentRef,
  ChatMessage,
  ChatUser,
  Conversation,
  ConversationSummary,
  MessagePart,
  MessagePaste,
  ProviderInfo,
  ProviderIssue,
  StreamingStore,
  SubagentPart,
  TodoItem,
  ToolCallPart,
  ToolCallStatus,
} from '../types'

const storyUser: ChatUser = {
  id: 'u-1',
  username: 'alice',
  name: 'Alice Example',
}

const LOREM =
  'The scheduler places the controller on the login node and fans partitions out across compute. Each turn streams through the same pipeline a real backend uses, so polish work here transfers directly.'

function words(count: number): string {
  const pool = LOREM.split(' ')
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    out.push(pool[i % pool.length] as string)
  }
  return out.join(' ')
}

// What the streaming adapter thinks aloud: paragraphs, so the tail scrolls
// and a reader who opens it mid-stream has something to read.
const REASONING_SCRIPT = [
  'The question is about the build, so start with the log rather than the config.',
  '\n\nThe log stops at step 380. That step allocates nodes, and the gpu partition only has four, so a request for more would hang there rather than fail outright.',
  '\n\nCompute has twelve idle nodes. If the job does not need GPU kernels it should run there instead; check the job spec for a gpu constraint before suggesting it.',
  '\n\nNo constraint in the spec. Answer: move it to compute, and say why the log looks like a hang.',
].join(' ')

let idCounter = 0
function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}-${idCounter}`
}

export function makeMessage(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: nextId('msg'),
    role: 'assistant',
    content: 'A reply.',
    timestamp: '2026-08-16T12:00:00Z',
    ...overrides,
  }
}

const MARKDOWN_TOUR = [
  'Here is a **markdown tour** covering the common shapes.\n\n```ts\nconst adapter = createMockChatAdapter()\nawait adapter.conversations.list()\n```\n\n| Partition | Nodes | State |\n|---|---|---|\n| compute | 12 | idle |\n| gpu | 4 | busy |\n\nInline math $$E = mc^2$$ and display math:\n\n$$\\sum_{i=1}^{n} x_i^2$$\n\n- [x] stream the reply\n- [ ] polish the renderer',
  'Second reply with `inline code`, a [link](https://example.com), and a list:\n\n1. First\n2. Second\n3. Third',
]

// Ages spread across the sidebar's date buckets, newest first.
const GROUP_AGES_DAYS = [0, 1, 3, 12, 45]

export function makeSummaries(options?: {
  count?: number
  sharedEvery?: number
  now?: string
}): ConversationSummary[] {
  const count = options?.count ?? 6
  const sharedEvery = options?.sharedEvery ?? 0
  const now = new Date(options?.now ?? '2026-08-16T12:00:00Z').getTime()
  const day = 24 * 60 * 60 * 1000
  return Array.from({ length: count }, (_, i) => {
    const ageDays = GROUP_AGES_DAYS[i % GROUP_AGES_DAYS.length] as number
    const shared = sharedEvery > 0 && i % sharedEvery === sharedEvery - 1
    return {
      id: `conv-${i + 1}`,
      title: shared ? `Shared cluster review ${i + 1}` : `Slurm sizing session ${i + 1}`,
      canCollaborate: shared,
      createdAt: new Date(now - ageDays * day - i * 60_000).toISOString(),
      isOwner: !shared,
      messageCount: 2,
      preview: 'How many nodes do I need…',
    }
  })
}

export function makeConversation(overrides?: {
  id?: string
  title?: string
  messages?: ChatMessage[]
}): Conversation {
  const id = overrides?.id ?? 'conv-1'
  const messages = overrides?.messages ?? [
    makeMessage({
      role: 'user',
      content: 'Give me a markdown tour.',
      author: storyUser,
      conversationId: id,
    }),
    makeMessage({
      role: 'assistant',
      content: MARKDOWN_TOUR[0],
      model: 'mock:local/canned-small',
      conversationId: id,
    }),
    makeMessage({
      role: 'user',
      content: 'And a shorter one?',
      author: storyUser,
      conversationId: id,
    }),
    makeMessage({
      role: 'assistant',
      content: MARKDOWN_TOUR[1],
      model: 'mock:local/canned-small',
      reasoning: 'Weighing which markdown constructs are still missing…',
      reasoningDuration: 2300,
      conversationId: id,
    }),
  ]
  return {
    id,
    title: overrides?.title ?? 'Markdown tour',
    messages,
    isOwner: true,
    createdAt: '2026-08-16T11:00:00Z',
  }
}

/** A conversation of `turns` questions and answers, for how the thread holds
 *  up when it is long: every answer carries markdown to render. */
export function makeLongConversation(turns: number, id = 'conv-1'): Conversation {
  const messages: ChatMessage[] = []
  let parentId: string | null = null
  for (let i = 0; i < turns; i++) {
    const question: ChatMessage = makeMessage({
      role: 'user',
      content: `Question ${i + 1}: ${words(8 + (i % 7))}?`,
      author: storyUser,
      conversationId: id,
      parentId,
    })
    const answer: ChatMessage = makeMessage({
      role: 'assistant',
      content: MARKDOWN_TOUR[i % MARKDOWN_TOUR.length] ?? '',
      model: 'mock:local/canned-small',
      conversationId: id,
      parentId: question.id,
    })
    messages.push(question, answer)
    parentId = answer.id
  }
  return makeConversation({ id, title: 'A long conversation', messages })
}

export interface StreamingKnobs {
  wordDelayMs?: number
  reasoningMs?: number
  replyWords?: number
  // Tool calls streamed as onPart deltas before the reply: each starts
  // running, works for toolMs, then resolves (the last one fails when
  // failLastTool is set) — the live pipeline the backend drives.
  toolCalls?: number
  toolMs?: number
  failLastTool?: boolean
  // A sentence streamed before the tool calls, as a model says what it will
  // check before it checks.
  narration?: string
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new DOMException('aborted', 'AbortError'))
      },
      { once: true },
    )
  })
}

const TOOL_SCRIPT = [
  { name: 'GrepSearch', args: { query: 'partition', path: 'internal/' } },
  { name: 'ReadFile', args: { path: 'internal/server/server.go' } },
  { name: 'Bash', args: { command: 'go test ./internal/server/...' } },
]

// Stream knobs.toolCalls scripted tool calls as onPart deltas, each running
// for toolMs before resolving (the last fails when failLastTool is set).
async function streamToolCalls(
  knobs: StreamingKnobs,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const toolCalls = knobs.toolCalls ?? 0
  const toolMs = knobs.toolMs ?? 900
  for (let i = 0; i < toolCalls; i++) {
    const tool = TOOL_SCRIPT[i % TOOL_SCRIPT.length] as {
      name: string
      args: object
    }
    const id = nextId('story-tool')
    handlers.onPart?.({
      type: 'tool_start',
      id,
      name: tool.name,
      args: JSON.stringify(tool.args),
    })
    await sleep(toolMs, signal)
    const fails = knobs.failLastTool && i === toolCalls - 1
    handlers.onPart?.({
      type: 'tool_end',
      id,
      result: fails
        ? 'error: exit status 1\nExit code: 1'
        : `line ${i + 1}: match in internal/server/server.go\nExit code: 0`,
      ...(fails ? { isError: true } : {}),
    })
  }
}

// A deterministic adapter over fixed conversations, with tunable streaming.
export function makeStaticAdapter(options?: {
  conversations?: Conversation[]
  summaries?: ConversationSummary[]
  streaming?: StreamingKnobs
  sharing?: boolean
  providerIssues?: ProviderIssue[]
  /** Each provider lists one model; omit for the single story provider. */
  providers?: ProviderInfo[]
  /** False for an adapter that returns models only, so owners come from
   *  each model's provider_owner. */
  listProviders?: boolean
  /** True for an empty attachment store, or the files it holds. */
  attachments?: boolean | AttachmentRef[]
  /** The host previews attachments itself rather than downloading them. */
  previewAttachments?: boolean
  /** Sessions whose service did not answer, as the picker lists them. */
  unreachableSessions?: { name: string; owner: string }[]
  /** Offered for an organization model ("org:" providers). */
  allocations?: Allocation[]
  /** The host's own tools, for the composer's tools menu. */
  tools?: ChatToolOption[]
}): ChatAdapter {
  const conversations = options?.conversations ?? [makeConversation()]
  const summaries =
    options?.summaries ??
    conversations.map((c) => ({
      id: c.id,
      title: c.title ?? 'Untitled',
      canCollaborate: false,
      createdAt: c.createdAt ?? '2026-08-16T11:00:00Z',
      isOwner: true,
      messageCount: c.messages.length,
    }))
  const byId = new Map(conversations.map((c) => [c.id, c]))
  const knobs = options?.streaming ?? {}

  const adapter: ChatAdapter = {
    conversations: {
      async list() {
        return summaries
      },
      async get(id: string) {
        const conv = byId.get(id)
        if (!conv) {
          throw new Error(`no story conversation ${id}`)
        }
        return conv
      },
      async create(title?: string) {
        const id = nextId('conv')
        const conv: Conversation = { id, title: title ?? null, messages: [] }
        byId.set(id, conv)
        return {
          id,
          ...(title !== undefined ? { title } : {}),
          canCollaborate: false,
          createdAt: new Date().toISOString(),
          isOwner: true,
          messageCount: 0,
        }
      },
      async rename() {},
      async remove() {},
    },
    models: {
      async list() {
        return {
          models: options?.providers
            ? options.providers.map((p) => ({
                id: `${p.user}:${p.name}/${p.name}-large`,
                object: 'model' as const,
                created: 0,
                owned_by: p.user,
                provider: p.displayName ?? p.name,
                provider_name: p.name,
                // Organization providers carry no owner on the model.
                provider_owner: p.user === 'org' ? '' : p.user,
                tool_calling_mode: 'none' as const,
              }))
            : [
                {
                  id: 'mock:story/streaming',
                  object: 'model' as const,
                  created: 0,
                  owned_by: 'story',
                  provider: 'Story Provider',
                  provider_name: 'story',
                  provider_owner: 'mock',
                  tool_calling_mode: 'none' as const,
                },
              ],
          unreachableSessions: options?.unreachableSessions ?? [],
          providerIssues: options?.providerIssues ?? [],
        }
      },
    },
    async streamCompletion(req, handlers: StreamHandlers, signal) {
      const reasoningMs = knobs.reasoningMs ?? 1200
      const wordDelayMs = knobs.wordDelayMs ?? 120
      const replyWords = knobs.replyWords ?? 40
      let reasoning = ''
      if (reasoningMs > 0) {
        // Real sentences at a steady pace across reasoningMs, so the live
        // tail, its fade and the fold into "Thought for" all show.
        const thought = REASONING_SCRIPT.split(' ')
        const steps = Math.max(1, Math.min(thought.length, Math.floor(reasoningMs / 60)))
        const perStep = Math.ceil(thought.length / steps)
        for (let i = 0; i < thought.length; i += perStep) {
          const chunk = `${thought.slice(i, i + perStep).join(' ')} `
          reasoning += chunk
          handlers.onReasoning?.(chunk)
          await sleep(reasoningMs / steps, signal)
        }
      }
      let content = ''
      if (knobs.narration) {
        for (const word of knobs.narration.split(' ')) {
          content += (content ? ' ' : '') + word
          handlers.onContent(`${word} `)
          await sleep(wordDelayMs, signal)
        }
        content += '\n\n'
        handlers.onContent('\n\n')
      }
      await streamToolCalls(knobs, handlers, signal)
      const reply = words(replyWords)
      for (const word of reply.split(' ')) {
        content += (content && !content.endsWith('\n') ? ' ' : '') + word
        handlers.onContent(`${word} `)
        await sleep(wordDelayMs, signal)
      }
      return {
        content,
        messageId: nextId('msg'),
        toolCalls: [],
        finishReason: 'stop',
        model: req.model,
        reasoning: reasoning.trim(),
        responsesOutput: [],
      }
    },
  }

  if (options?.sharing) {
    adapter.sharing = {
      async listPermissions() {
        return [
          {
            id: 'p-1',
            team: 'g-1',
            teamName: 'HPC Admins',
            permission: 'collaborate',
            entireOrganization: false,
          },
          {
            id: 'p-2',
            team: null,
            teamName: null,
            permission: 'view',
            entireOrganization: true,
          },
        ]
      },
      async listGroups() {
        return [
          { id: 'g-1', name: 'HPC Admins' },
          { id: 'g-2', name: 'Research' },
          { id: 'g-3', name: 'Interns' },
        ]
      },
      async addPermission() {},
      async updatePermission() {},
      async removePermission() {},
    }
  }

  if (options?.attachments) {
    const stored = Array.isArray(options.attachments) ? options.attachments : []
    adapter.attachments = {
      async list() {
        return { attachments: stored, total: stored.length, hasMore: false }
      },
      async upload() {
        throw new Error('uploads are not stubbed in the workshop')
      },
      async remove() {},
      downloadUrl: attachmentUrl,
      ...(options.previewAttachments ? { onOpen: () => {} } : {}),
    }
  }

  const providers = options?.providers
  if (providers && options?.listProviders !== false) {
    adapter.providers = {
      async list() {
        return providers
      },
    }
  }
  const allocations = options?.allocations
  if (allocations) {
    adapter.allocations = { list: async () => allocations }
  }
  const tools = options?.tools
  if (tools) {
    adapter.tools = { list: async () => tools }
  }
  return adapter
}

// ---- Attachments -----------------------------------------------------------

const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">
<rect width="320" height="200" fill="#5b7fa6"/><circle cx="250" cy="55" r="28" fill="#f2d16b"/>
<path d="M0 200 L110 80 L190 160 L240 110 L320 200 Z" fill="#2f4a68"/></svg>`

const PICTURE_SIZE = { previewWidth: 320, previewHeight: 200 }

const pictureUrls = new Map<string, string>()

/** A workshop download URL: a picture for an image, a page anchor otherwise.
 *  jsdom has no object URLs, so the smoke test gets the anchor. */
function attachmentUrl(id: string): string {
  if (!id.startsWith('img') || typeof URL.createObjectURL !== 'function') {
    return `#${id}`
  }
  let url = pictureUrls.get(id)
  if (!url) {
    url = URL.createObjectURL(new Blob([PICTURE], { type: 'image/svg+xml' }))
    pictureUrls.set(id, url)
  }
  return url
}

/** Tools a host's backend runs itself, as the composer's tools menu lists them. */
export function makeTools(): ChatToolOption[] {
  return [
    {
      id: 'list_clusters',
      label: 'List clusters',
      description: 'Names your clusters and their state',
    },
    { id: 'list_storage', label: 'List storage', description: 'Names your buckets and disks' },
    { id: 'read_docs', label: 'Read the docs' },
  ]
}

/** Files as a store lists them: two pictures, a document and a log; ids that
 *  start with "img" download as a picture. */
export function makeAttachments(): AttachmentRef[] {
  return [
    {
      id: 'img-1',
      filename: 'cluster-dashboard.png',
      contentType: 'image/png',
      size: 284_310,
      uploadedAt: '2026-08-16T10:12:00Z',
    },
    {
      id: 'doc-1',
      filename: 'quarterly-capacity-report.pdf',
      contentType: 'application/pdf',
      size: 1_482_004,
      uploadedAt: '2026-08-15T16:40:00Z',
    },
    {
      id: 'img-2',
      filename: '',
      contentType: 'image/png',
      size: 98_120,
      uploadedAt: '2026-08-14T09:05:00Z',
    },
    {
      id: 'log-1',
      filename: 'build.log',
      contentType: 'text/plain',
      size: 12_870,
      uploadedAt: '2026-08-12T13:30:00Z',
    },
  ]
}

/** Pictures sent with a message. The first carries an inline preview, as a host
 *  that sends one has it before the file loads; ids start with "img", so each
 *  downloads as a picture. */
export function makeImageAttachments(): AttachmentRef[] {
  return [
    {
      id: 'img-preview',
      filename: 'queue-depth.png',
      contentType: 'image/png',
      size: 412_880,
      uploadedAt: '2026-08-16T10:12:00Z',
      previewUrl: `data:image/svg+xml,${encodeURIComponent(PICTURE)}`,
      ...PICTURE_SIZE,
    },
    {
      id: 'img-3',
      filename: 'node-usage.png',
      contentType: 'image/png',
      size: 198_400,
      uploadedAt: '2026-08-16T10:12:00Z',
    },
    {
      id: 'img-4',
      filename: '',
      contentType: 'image/png',
      size: 64_200,
      uploadedAt: '2026-08-16T10:12:00Z',
    },
  ]
}

// ---- Agent transcript part factories ---------------------------------------

export function makeToolCallPart(options?: {
  name?: string | undefined
  status?: ToolCallStatus
  argChars?: number
  resultLines?: number
  startLine?: number
  command?: string
}): ToolCallPart {
  const name = options?.name ?? 'Bash'
  const status = options?.status ?? 'ok'
  const resultLines = options?.resultLines ?? 6
  const argPad = options?.argChars && options.argChars > 0 ? words(options.argChars / 6) : ''
  const args =
    name === 'Bash'
      ? JSON.stringify({
          command: options?.command ?? `grep -rn "partition" internal/ ${argPad}`.trim(),
        })
      : JSON.stringify({ path: 'internal/server/server.go', note: argPad })
  const result =
    status === 'error'
      ? `error: exit status 1\ncommand failed\nExit code: 1`
      : `${Array.from({ length: resultLines }, (_, i) => `line ${i + 1}: match in internal/server/server.go`).join('\n')}\nExit code: 0`
  return {
    kind: 'tool_call',
    id: nextId('tool'),
    name,
    args,
    status,
    ...(status === 'running' ? {} : { result }),
    ...(options?.startLine !== undefined ? { startLine: options.startLine } : {}),
  }
}

/** An EditFile call. `rewriteLines` instead rewrites a generated table of that
 *  many lines, every one changed, for an edit too large to diff exactly. */
export function makeEditDiffPart(options?: {
  startLine?: number
  rewriteLines?: number
}): ToolCallPart {
  const rewrite = options?.rewriteLines
  const table = (version: number) =>
    Array.from(
      { length: rewrite ?? 0 },
      (_, i) => `\t{ID: ${i + 1}, Name: "region-${i + 1}", Weight: ${(i * 7 + version) % 100}},`,
    ).join('\n')
  return {
    kind: 'tool_call',
    id: nextId('tool'),
    name: 'EditFile',
    args: JSON.stringify({
      file_path: rewrite ? 'internal/server/regions_gen.go' : 'internal/server/server.go',
      old_string: rewrite
        ? table(0)
        : 'const idleTimeout = 60 * time.Second\nconst shutdownTimeout = 15 * time.Second',
      new_string: rewrite
        ? table(1)
        : 'const idleTimeout = 90 * time.Second\nconst shutdownTimeout = 30 * time.Second\nconst drainTimeout = 5 * time.Second',
    }),
    status: 'ok',
    result: 'Edited internal/server/server.go',
    startLine: options?.startLine ?? 31,
  }
}

export function makeWriteFilePart(): ToolCallPart {
  return {
    kind: 'tool_call',
    id: nextId('tool'),
    name: 'WriteFile',
    args: JSON.stringify({
      file_path: 'scripts/drain.sh',
      content: '#!/usr/bin/env bash\nset -euo pipefail\nkubectl drain "$1" --ignore-daemonsets\n',
    }),
    status: 'ok',
    result: 'Wrote 3 lines to scripts/drain.sh',
  }
}

const SUBAGENT_STATUSES = ['running', 'done', 'failed'] as const

export function makeSubagentParts(options?: { count?: number }): SubagentPart[] {
  const count = options?.count ?? 3
  return Array.from({ length: count }, (_, i) => {
    const status = SUBAGENT_STATUSES[i % SUBAGENT_STATUSES.length] ?? 'running'
    return {
      kind: 'subagent' as const,
      id: nextId('sub'),
      status,
      agentType: i % 2 === 0 ? 'Explore' : 'general-purpose',
      color: i % 2 === 0 ? 'cyan' : 'magenta',
      background: i === 1,
      description: `Investigate shard ${i + 1} timeouts`,
      actions: [
        'Reading packages/e2e/playwright.config.ts',
        'Grepping for retry markers',
        `Checking shard ${i + 1} artifacts`,
      ],
      ...(status === 'done' ? { summary: `Shard ${i + 1}: flake, passed on retry` } : {}),
      ...(status === 'failed' ? { summary: 'Timed out fetching artifacts' } : {}),
    }
  })
}

const confirmSamples: Record<ApprovalSubject, Partial<ApprovalPart>> = {
  command: {
    toolName: 'Bash',
    command: 'kubectl delete pod web-frontend-7d9f --grace-period=0',
    reason: 'Command deletes a running pod',
  },
  code: {
    toolName: 'NotebookRun',
    subject: 'code',
    command: "df = pd.read_parquet('runs.parquet')\ndf.groupby('shard').failures.sum()",
  },
  path: {
    toolName: 'ReadFile',
    subject: 'path',
    command: 'ReadFile /etc/slurm/slurm.conf',
    reason: 'file is outside the workspace',
  },
  call: {
    toolName: 'mcp__tickets__create_issue',
    subject: 'call',
    command: 'mcp__tickets__create_issue {"title":"Shard 12 flakes on publish"}',
  },
}

const askSamples: ApprovalQuestion[] = [
  {
    question: 'Which shards should I retry?',
    header: 'Retry scope',
    options: [
      { label: 'Shard 4', description: 'instance-selector failures' },
      { label: 'Shard 12', description: 'publish-cloud-cluster failures' },
      { label: 'All shards', description: 'full re-run (slow)' },
    ],
  },
  {
    question: 'Which runners should the retry use?',
    header: 'Runners',
    options: [
      { label: 'Self-hosted', description: 'the pool the failures ran on' },
      { label: 'Hosted', description: 'slower to start, but isolated' },
    ],
  },
  { question: 'Anything I should check before retrying?', header: 'Checks' },
  {
    question: 'Should anyone hear when it finishes?',
    options: [{ label: 'The on-call channel' }, { label: 'Nobody' }],
  },
]

const askPreviewSamples = [
  'retry  shard-4\n  instance-selector      3 failed\n  ──────────────────────────\n  about 4 min on self-hosted',
  'retry  shard-12\n  publish-cloud-cluster  5 failed\n  ──────────────────────────\n  about 6 min on self-hosted',
  '```sh\npw runs retry --all-shards\n```\nRe-runs **every** shard, about 25 minutes.',
]

const askAnswerSamples: ApprovalQuestionAnswer[] = [
  { picked: ['Shard 4'] },
  { picked: ['Hosted'] },
  {},
  { picked: ['The on-call channel'] },
]

export function makeApprovalPart(options?: {
  kind?: 'confirm' | 'ask'
  resolved?: boolean
  multiSelect?: boolean
  subject?: ApprovalSubject
  /** Up to four; none is an ask the card can't read. */
  questions?: number
  chat?: boolean
  /** On the first question's options. */
  previews?: boolean
  /** A path confirm's directory option names the directory it opens. */
  namedDirectory?: boolean
  /** A resolved ask's first answer carries a note. */
  notes?: boolean
  /** A resolved ask's first answer is a long one the reader typed. */
  longAnswer?: boolean
}): ApprovalPart {
  const kind = options?.kind ?? 'confirm'
  const count = Math.min(Math.max(options?.questions ?? 1, 0), askSamples.length)
  const questions = askSamples.slice(0, count).map((q, i) => {
    if (i !== 0) {
      return q
    }
    return {
      ...q,
      ...(options?.multiSelect ? { multiSelect: true } : {}),
      ...(options?.previews
        ? {
            options: (q.options ?? []).map((o, j) => {
              const preview = askPreviewSamples[j]
              return preview ? { ...o, preview } : o
            }),
          }
        : {}),
    }
  })
  const subject = options?.subject ?? 'command'
  const base: ApprovalPart =
    kind === 'confirm'
      ? {
          kind: 'approval',
          id: nextId('appr'),
          approvalKind: 'confirm',
          ...confirmSamples[subject],
          agent: 'main',
          mode: 'accept-edits',
          ...(options?.namedDirectory && subject === 'path'
            ? {
                allowDirectoryLabel:
                  'Yes, and allow /etc/slurm and everything under it for the session',
              }
            : {}),
        }
      : { kind: 'approval', id: nextId('appr'), approvalKind: 'ask', questions }
  if (options?.resolved) {
    base.resolved = true
    if (kind === 'confirm') {
      base.answer = 'Allowed once'
    } else {
      // An ask the card can't read still records what was answered.
      const answers = askAnswerSamples.slice(0, Math.max(count, 1))
      const [first = {}, ...rest] = answers
      base.answers = [
        {
          ...(options.longAnswer
            ? {
                text: 'Shards 4 and 12, but only the jobs that failed on the self-hosted pool after the runner image update this morning',
              }
            : first),
          ...(options.notes ? { notes: 'Skip the ones already marked flaky' } : {}),
        },
        ...rest,
      ]
      if (options.chat) {
        base.chat = true
      }
    }
  }
  return base
}

export function makeTodoSnapshot(options?: { pending?: number; completed?: number }): MessagePart {
  const pending = options?.pending ?? 2
  const completed = options?.completed ?? 2
  const todos: TodoItem[] = [
    ...Array.from({ length: completed }, (_, i) => ({
      content: `Port summary logic for tool ${i + 1}`,
      status: 'completed' as const,
    })),
    {
      content: 'Render rollup folding',
      status: 'in_progress' as const,
      activeForm: 'Rendering rollup folding',
    },
    ...Array.from({ length: pending }, (_, i) => ({
      content: `Polish diff emphasis pass ${i + 1}`,
      status: 'pending' as const,
    })),
  ]
  return { kind: 'todo_snapshot', todos }
}

export function makeAgentTurn(): ChatMessage {
  return makeMessage({
    role: 'assistant',
    content: null,
    model: 'demo-agent',
    parts: [
      { kind: 'text', text: 'Looking into the failing shard now.' },
      {
        kind: 'reasoning',
        text: 'The locator resolves but stays invisible — checking what gates the form.',
        durationMs: 3400,
      },
      makeToolCallPart({ name: 'GrepSearch', status: 'ok', resultLines: 4 }),
      makeToolCallPart({ name: 'ReadFile', status: 'ok', resultLines: 3 }),
      makeToolCallPart({ status: 'ok', resultLines: 8 }),
      makeEditDiffPart(),
      {
        kind: 'warning',
        text: 'The e2e budget is a ceiling — the fix must make the work faster.',
      },
      ...makeSubagentParts({ count: 2 }),
      makeApprovalPart({ kind: 'confirm', resolved: true }),
      makeTodoSnapshot(),
      {
        kind: 'text',
        text: 'Fixed: the form no longer gates on the slow asset. Verifying next.',
      },
    ],
  })
}

// A chat-surface turn: tool calls in parts alongside flat content, the way an
// OpenAI-compatible backend stores a tool-loop reply. Renders as tool blocks
// above the answer with the normal message chrome (copy, regenerate, meta).
export function makeHybridTurn(): ChatMessage {
  return makeMessage({
    role: 'assistant',
    content: 'The registered `helloworld` workflow has one job, `first`, and no dependencies.',
    model: 'mock:local/canned-small',
    reasoning: 'The user wants the DAG — fetch the workflow and render it.',
    reasoningDuration: 8000,
    parts: [
      {
        kind: 'tool_call',
        id: nextId('tool'),
        name: 'get_workflow',
        args: JSON.stringify({ name: 'helloworld' }),
        status: 'ok',
        result: '1 jobs, 0 edges',
      },
      {
        kind: 'tool_call',
        id: nextId('tool'),
        name: 'show_in_viewer',
        args: JSON.stringify({ kind: 'workflow_dag', target: 'helloworld' }),
        status: 'ok',
        result: 'inline DAG + link for helloworld',
      },
    ],
  })
}

// ---- Paste factories -------------------------------------------------------

export function makePasteText(lines: number): string {
  return Array.from(
    { length: lines },
    (_, i) =>
      `[${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}] step ${i + 1}/${lines}: compiling internal/server/server.go`,
  ).join('\n')
}

export function makePaste(id: number, text: string, options?: { inline?: boolean }): MessagePaste {
  const lines = countLines(text)
  return {
    placeholder: `[Pasted text #${id} +${lines} lines]`,
    id,
    lines,
    bytes: utf8Bytes(text),
    ...(options?.inline ? { inline: true, text } : {}),
  }
}

/** How the stub host answers an upload; `saving` never answers. */
export type PasteOutcome = 'saved' | 'saving' | 'refused' | 'unsupported'

// A host that stores pastes. Uploads answer with `outcomes` in order, and
// save once those run out.
export function makeComposerPastes(options?: {
  inlineMaxBytes?: number
  uploadMs?: number
  outcomes?: PasteOutcome[]
}): ComposerPastes {
  const outcomes = [...(options?.outcomes ?? [])]
  let saved = 0
  return {
    inlineMaxBytes: options?.inlineMaxBytes ?? 4_000,
    async upload(text): Promise<PasteUploadResult> {
      const outcome = outcomes.shift() ?? 'saved'
      if (outcome === 'saving') {
        return new Promise(() => {})
      }
      await sleep(options?.uploadMs ?? 600)
      if (outcome === 'refused') {
        return {
          error: 'The session stopped before the paste was saved. Start it and paste again.',
        }
      }
      if (outcome === 'unsupported') {
        return { unsupported: true }
      }
      saved += 1
      return { paste: makePaste(saved, text) }
    },
  }
}

// A host's emoji table, cut down to a few shortcodes.
export const storyEmojiShortcodes: Readonly<Record<string, string>> = {
  '+1': '👍',
  crown: '👑',
  donkey: '🫏',
  eye: '👁️',
  eyeglasses: '👓',
  eyes: '👀',
  frog: '🐸',
  heart: '❤️',
  honey_pot: '🍯',
  ice_hockey: '🏒',
  key: '🔑',
  money_with_wings: '💸',
  monkey: '🐒',
  robot: '🤖',
  rocket: '🚀',
  rofl: '🤣',
  rolling_eyes: '🙄',
  rooster: '🐓',
  rose: '🌹',
  thumbsup: '👍',
  trophy: '🏆',
  turkey: '🦃',
  woman_technologist: '👩‍💻',
  x: '❌',
}

// Types into the story's composer and sends, the way a reader would.
export function sendFromComposer(canvasElement: HTMLElement, text: string) {
  const textarea = canvasElement.querySelector('textarea')
  if (!textarea) {
    return
  }
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
  setter?.call(textarea, text)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
}

// Untrusted paste events never insert text, so only pastes the composer turns
// into cards show up.
export function pasteIntoComposer(canvasElement: HTMLElement, text: string) {
  const textarea = canvasElement.querySelector('textarea')
  if (!textarea) {
    return
  }
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', text)
  textarea.dispatchEvent(
    new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
  )
}

// ---- Provider harness ------------------------------------------------------

const StoryNavigationContext = createContext<((id: string | null) => void) | undefined>(undefined)

/** A chat link that stays inside Storybook; external targets open in a new tab. */
function StoryChatLink({ target, className, title, onClick, children }: ChatLinkProps) {
  const onNavigate = useContext(StoryNavigationContext)
  if (target.kind === 'external') {
    return (
      <a href={target.href} target="_blank" rel="noreferrer" className={className} title={title}>
        {children}
      </a>
    )
  }
  return (
    <a
      href={target.kind === 'conversation' ? `#${target.id}` : `#${target.kind}`}
      className={className}
      title={title}
      onClick={(e) => {
        e.preventDefault()
        onClick?.(e)
        if (target.kind === 'conversation') {
          onNavigate?.(target.id)
        } else if (target.kind === 'newChat') {
          onNavigate?.(null)
        }
      }}
    >
      {children}
    </a>
  )
}

const noopNavigation = {
  toConversation() {},
  toNewChat() {},
}

// Stories are excluded from the stylesheet's `@source` scan so their classes
// never ship, which means a utility used only here has no rule. Height comes
// from an inline style so the story viewport cannot depend on that scan.
export function StoryViewport({ children }: { children: ReactNode }) {
  return <div style={{ height: '100dvh' }}>{children}</div>
}

export function StoryChat({
  adapter,
  config,
  conversationId = 'conv-1',
  onNavigate,
  sidebarControl,
  children,
}: {
  adapter?: ChatAdapter
  config?: ChatUIConfig
  conversationId?: string | null
  onNavigate?: (id: string | null) => void
  /** The host owning the sidebar, as ChatProvider takes it. */
  sidebarControl?:
    | Pick<ChatProviderProps, 'sidebar' | 'onSidebarChange' | 'drawerOpen' | 'onDrawerOpenChange'>
    | undefined
  children: ReactNode
}) {
  const resolved = useMemo(() => adapter ?? makeStaticAdapter(), [adapter])
  const resolvedConfig = useMemo(() => ({ LinkComponent: StoryChatLink, ...config }), [config])
  const navigation = useMemo(
    () =>
      onNavigate
        ? {
            toConversation: (id: string) => onNavigate(id),
            toNewChat: () => onNavigate(null),
          }
        : noopNavigation,
    [onNavigate],
  )
  return (
    <StoryNavigationContext value={onNavigate}>
      <ChatProvider
        adapter={resolved}
        currentUser={storyUser}
        navigation={navigation}
        activeConversationId={conversationId}
        config={resolvedConfig}
        {...sidebarControl}
      >
        {children}
      </ChatProvider>
    </StoryNavigationContext>
  )
}

/** Reveals text a few words at a time over durationMs, the way a stream
 *  delivers it, and reports when it is all in. Starts again whenever the
 *  text, duration or run changes. */
export function useStreamedText(
  text: string,
  durationMs: number,
  run = 0,
): { text: string; done: boolean } {
  const words = useMemo(() => text.split(' '), [text])
  const [shown, setShown] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: run restarts the stream
  useEffect(() => {
    setShown(0)
    const step = Math.max(16, durationMs / words.length)
    const timer = setInterval(() => {
      setShown((n) => {
        if (n + 1 >= words.length) {
          clearInterval(timer)
        }
        return Math.min(words.length, n + 1)
      })
    }, step)
    return () => clearInterval(timer)
  }, [words, durationMs, run])
  return { text: words.slice(0, shown).join(' '), done: shown >= words.length }
}

/** A reply held outside React, as a host that streams it through a store keeps one: `set` hands
 *  the views subscribed to it the next frame. */
export function makeReplyStore(): StreamingStore & { set: (reply: ChatMessage | null) => void } {
  let reply: ChatMessage | null = null
  const listeners = new Set<() => void>()
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => reply,
    set: (next) => {
      reply = next
      for (const listener of listeners) {
        listener()
      }
    },
  }
}

/** More tools than the menu holds, so the composer lists them in a modal. */
export function makeManyTools(): ChatToolOption[] {
  return [
    ...makeTools(),
    {
      id: 'list_runs',
      label: 'List workflow runs',
      description: 'Your recent runs and their status',
    },
    { id: 'list_sessions', label: 'List sessions', description: 'Desktops and apps you have open' },
    { id: 'list_costs', label: 'Read costs', description: 'Spend by cluster and group' },
    { id: 'list_workflows', label: 'List workflows', description: 'Workflows you can run' },
    { id: 'list_buckets', label: 'List buckets', description: 'Buckets you can read' },
    { id: 'read_logs', label: 'Read run logs', description: 'The output of a workflow run' },
    {
      id: 'start_cluster',
      label: 'Start a cluster',
      description: 'Start a cluster that is off',
      asksFirst: true,
    },
    {
      id: 'stop_cluster',
      label: 'Stop a cluster',
      description: 'Stop a running cluster, keeping its disks',
      asksFirst: true,
    },
    {
      id: 'create_storage',
      label: 'Create storage',
      description: 'Save a new disk or file system definition',
      asksFirst: true,
    },
    {
      id: 'destroy_storage',
      label: 'Destroy storage',
      description: 'Delete storage and its data in the cloud',
      asksFirst: true,
    },
    {
      id: 'cancel_run',
      label: 'Cancel a run',
      description: 'Cancel a running workflow run',
      asksFirst: true,
    },
  ]
}

/** A teammate in a shared conversation. */
export const storyTeammate: ChatUser = { id: 'u-2', username: 'bob', name: 'Bob Rivera' }

/** A question and the reply that paused on a call waiting for approval. */
export function makeHeldCallTurn(options?: {
  conversationId?: string
  asker?: ChatUser
}): ChatMessage[] {
  const conversationId = options?.conversationId ?? 'conv-held'
  return [
    makeMessage({
      id: 'u-stop',
      role: 'user',
      content: "gputraining has been idle all weekend, stop it so it isn't billing",
      author: options?.asker ?? storyUser,
      conversationId,
    }),
    makeMessage({
      id: 'a-held',
      parentId: 'u-stop',
      role: 'assistant',
      content: '',
      conversationId,
      parts: [
        {
          kind: 'tool_call',
          id: 'call-stop',
          name: 'stop_cluster',
          args: '{"clusterName":"gputraining"}',
          status: 'waiting',
        },
        {
          kind: 'approval',
          id: 'call-stop',
          approvalKind: 'confirm',
          subject: 'call',
          canAllowDirectory: false,
          expiresAt: '2099-01-01T00:00:00Z',
        },
      ],
    }),
  ]
}

/** Answers a held call the way a gateway does: the call's result, then the
 *  reply going on from it. */
export const resumeHeldCall: ChatAdapter['streamCompletion'] = async (req, handlers) => {
  const allowed = req.resume?.allowed !== false
  handlers.onPart?.({
    type: 'tool_end',
    id: req.resume?.toolCallId ?? '',
    result: allowed ? '{"status":"stopping"}' : 'The user declined this call.',
    ...(allowed ? {} : { isError: true }),
  })
  const content = allowed
    ? 'gputraining is stopping. Its disks and settings stay, so you can start it again whenever you need it.'
    : 'Okay, I left gputraining running.'
  handlers.onContent(content)
  return {
    content,
    messageId: nextId('msg'),
    toolCalls: [],
    finishReason: 'stop',
    model: req.model,
    reasoning: '',
    responsesOutput: [],
  }
}

// ---- History a host loads a page at a time ---------------------------------

/** One entry of a long agent session as its server keeps it: a prompt, or one part of a reply. */
export type HistoryItem = { kind: 'prompt'; text: string } | { kind: 'part'; part: MessagePart }

const HISTORY_TOOLS = ['ReadFile', 'GrepSearch', 'Bash'] as const

/** A long agent session: `turns` prompts, each answered by `calls` tool calls and a line saying
 *  what they found. Each item is named from its position, as a server that pages it names it. */
export function makeAgentHistory(turns: number, calls: number): HistoryItem[] {
  const items: HistoryItem[] = []
  for (let n = 1; n <= turns; n++) {
    items.push({ kind: 'prompt', text: `Run shard ${n} and tell me what failed.` })
    for (let i = 0; i < calls; i++) {
      const part = makeToolCallPart({
        name: HISTORY_TOOLS[i % HISTORY_TOOLS.length],
        resultLines: 2,
      })
      items.push({ kind: 'part', part: { ...part, id: `call-${items.length}` } })
    }
    items.push({
      kind: 'part',
      part: { kind: 'text', text: `Shard ${n} passed once the flaky wait was retried.` },
    })
  }
  return items
}

/** The messages of items [from, to), as a host draws one page of history: a message for each
 *  prompt, and one for each run of a reply's parts, named from the position of its first item so
 *  it keeps its name as the pages above arrive. A page that starts in the middle of a reply
 *  starts with a message that continues it. */
export function historyMessages(items: HistoryItem[], from: number, to: number): ChatMessage[] {
  const messages: ChatMessage[] = []
  let reply: ChatMessage | null = null
  for (let i = from; i < Math.min(to, items.length); i++) {
    const item = items[i] as HistoryItem
    if (item.kind === 'prompt') {
      reply = null
      messages.push({ id: `item-${i}`, role: 'user', content: item.text })
      continue
    }
    if (!reply) {
      reply = {
        id: `item-${i}`,
        role: 'assistant',
        content: null,
        parts: [],
        ...(i === from && items[i - 1]?.kind === 'part' ? { continues: true } : {}),
      }
      messages.push(reply)
    }
    reply.parts?.push(item.part)
  }
  return messages
}

/** The text a find of the server's copy of history reads in an item. */
export function historyItemText(item: HistoryItem): string {
  return item.kind === 'prompt' ? item.text : item.part.kind === 'text' ? item.part.text : ''
}
