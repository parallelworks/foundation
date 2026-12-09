// The page the chat benchmark measures: a production build of a long agent session drawn as a
// host draws one, with the list of sessions beside it, find on, and every run of calls folded.
import '../../dist/styles/fonts.css'
import '../../dist/styles.css'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ChatLayout from '../../src/ai/components/ChatLayout'
import SessionView from '../../src/ai/components/SessionView'
import { FIND_IN_TRANSCRIPT_EVENT } from '../../src/ai/core/events'
import { makeStaticAdapter, makeSummaries, StoryChat } from '../../src/ai/stories/harness'
import type { ChatMessage, MessagePart, ToolCallPart } from '../../src/ai/types'
import { UIProvider } from '../../src/components/Provider'
import { applyTheme, DEFAULT_THEME, deriveTheme, schemeFor } from '../../src/theme/index'

const WORDS =
  `the session daemon reads its transcript from disk and hands the web each message in order
while the composer waits for the reply to finish streaming so the user can type again without
losing what they wrote before the turn ended handler route ingress gateway token lease machine
worktree branch commit reviewer approval subagent pipeline cache budget bundle chunk render commit
layout paint frame socket buffer offset cursor index migration schema field column retry backoff
timeout deadline context cancel channel mutex goroutine allocation cluster workflow notebook
storage bucket`.split(/\s+/)
const FUNCS = [
  'loadSession',
  'appendMessages',
  'readTail',
  'fitPreview',
  'routeEvents',
  'handleTurn',
  'flushQueue',
  'decodeFrame',
]
const PACKAGES = ['cmd/session', 'internal/models', 'internal/handlers', 'internal/apierror']

/** Numbers below `n` in the same order on every build and every load. */
function seeded(start: number) {
  let seed = start
  return (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
  }
}

// The same session on every build and every load.
const random = seeded(42)
const pick = <T,>(xs: T[], from = random) => xs[from(xs.length)] as T

function sentence(n: number, from = random): string {
  const s = Array.from({ length: n }, () => pick(WORDS, from)).join(' ')
  return `${s[0]?.toUpperCase()}${s.slice(1)}.`
}

// With `?wide`, each reply also ends in code and a table wider than a desktop's column, drawn from
// numbers of their own, so the rest of the session is the same as without.
const WIDE = new URLSearchParams(location.search).has('wide')
const wideRandom = seeded(7)

function wide(): string {
  const words = (n: number) => sentence(n, wideRandom).slice(0, -1).toLowerCase()
  const code = [
    `// ${sentence(18 + wideRandom(8), wideRandom)}`,
    `func ${pick(FUNCS, wideRandom)}Detail(ctx context.Context, id string) error {`,
    `\tlog.Printf("${words(8)}: %s", id) // ${sentence(12 + wideRandom(6), wideRandom)}`,
    `\treturn fmt.Errorf("${words(14 + wideRandom(6))}: %w", errBusy)`,
    '}',
  ]
  const columns = ['Step', 'Reader', 'Writer', 'Before', 'After', 'Notes']
  let table = `| ${columns.join(' | ')} |\n|${columns.map(() => '---').join('|')}|\n`
  for (let i = 0; i < 3; i++) {
    table += `| ${columns.map(() => pick(WORDS, wideRandom)).join(' | ')} |\n`
  }
  return `\n\`\`\`go\n${code.join('\n')}\n\`\`\`\n\n${table}`
}

const paragraph = (sentences: number) =>
  Array.from({ length: sentences }, () => sentence(8 + random(14))).join(' ')

function goCode(lines: number): string[] {
  const out: string[] = []
  while (out.length < lines) {
    out.push(
      `func ${pick(FUNCS)}(ctx context.Context, id string) (*Session, error) {`,
      '\tpath, err := sessionFilePath(id)',
      '\tif err != nil {',
      '\t\treturn nil, err',
      '\t}',
      `\tdata, err := os.ReadFile(path) // ${sentence(5)}`,
      '\tif err != nil {',
      '\t\treturn nil, fmt.Errorf("read %s: %w", path, err)',
      '\t}',
      '\treturn parse(data)',
      '}',
      '',
    )
  }
  return out.slice(0, lines)
}

const numbered = (lines: string[], start: number) =>
  lines.map((l, i) => `${String(start + i).padStart(6)}\t${l}`).join('\n')

function testOutput(lines: number): string {
  return Array.from({ length: lines }, () => {
    switch (random(6)) {
      case 0:
        return `=== RUN   Test${pick(FUNCS)}/${pick(WORDS)}`
      case 1:
        return `--- PASS: Test${pick(FUNCS)} (0.${random(99)}s)`
      case 2:
        return `ok  \texample.com/app/${pick(PACKAGES)}\t${random(9)}.${random(999)}s`
      default:
        return `    ${pick(FUNCS)}_test.go:${10 + random(800)}: ${sentence(6 + random(8))}`
    }
  }).join('\n')
}

let calls = 0
const call = (name: string, args: Record<string, unknown>, result: string): ToolCallPart => ({
  kind: 'tool_call',
  id: `call-${++calls}`,
  name,
  args: JSON.stringify(args),
  status: 'ok',
  result,
})

/** What an agent says before a call, and now and then what it thought first. */
function say(text: string): MessagePart[] {
  return [
    ...(random(3) === 0 ? [{ kind: 'reasoning' as const, text: paragraph(2 + random(3)) }] : []),
    ...(text ? [{ kind: 'text' as const, text }] : []),
  ]
}

function finalReply(): string {
  let reply = `## What changed\n\n${paragraph(3)}\n\n`
  for (let i = 0; i < 3 + random(3); i++) {
    reply += `- **${pick(WORDS)}**: ${sentence(8)} \`${pick(FUNCS)}()\` ${sentence(6)}\n`
  }
  if (random(2) === 0) {
    reply += `\n\`\`\`go\n${goCode(8 + random(10)).join('\n')}\n\`\`\`\n`
  }
  if (random(3) === 0) {
    reply += '\n| Profile | Before | After |\n|---|---|---|\n'
    for (let i = 0; i < 4; i++) {
      reply += `| ${pick(WORDS)} | ${10 + random(90)} ms | ${5 + random(40)} ms |\n`
    }
  }
  return `${reply}\n${paragraph(2)}\n${WIDE ? wide() : ''}`
}

/** A turn as an agent works one: it reads the branch, searches and reads files, edits three times,
 *  runs the tests and a vet, and sums up what it did. */
function turn(n: number): ChatMessage[] {
  const path = `cmd/session/${pick(FUNCS)}.go`
  const parts: MessagePart[] = [
    ...say(sentence(10)),
    call('Bash', { command: 'git status --short && git log --oneline -5' }, ` M ${path}`),
    ...say(''),
    call(
      'GrepSearch',
      { pattern: pick(FUNCS), path: 'cmd/session' },
      Array.from(
        { length: 15 + random(20) },
        () => `${path}:${10 + random(900)}:\t${goCode(1)[0]}`,
      ).join('\n'),
    ),
    call('ReadFile', { path }, numbered(goCode(80 + random(120)), 1)),
    call('GlobSearch', { pattern: '**/*.go' }, `${path}\n`.repeat(20)),
  ]
  for (let e = 0; e < 3; e++) {
    parts.push(
      ...say(sentence(12)),
      call(
        'EditFile',
        {
          file_path: path,
          old_string: goCode(5 + random(10)).join('\n'),
          new_string: goCode(6 + random(14)).join('\n'),
        },
        `Edited ${path}`,
      ),
    )
  }
  parts.push(
    ...say(sentence(9)),
    call('Bash', { command: 'go test ./cmd/session/... -count=1' }, testOutput(120 + random(200))),
    ...say(''),
    call('Bash', { command: 'go vet ./... && git diff --stat' }, testOutput(10)),
    ...say(finalReply()),
  )
  return [
    { id: `ask-${n}`, role: 'user', content: paragraph(1 + random(3)) },
    { id: `work-${n}`, role: 'assistant', content: null, parts },
  ]
}

applyTheme(document.documentElement, deriveTheme(schemeFor(DEFAULT_THEME, 'light')))
const session = Array.from({ length: 60 }, (_, n) => turn(n)).flat()
const adapter = makeStaticAdapter({ summaries: makeSummaries({ count: 120 }) })
let addReply: (id: string, text: string) => void = () => {}

/** The session, and the replies the runner adds to it once it is drawn. */
function Session() {
  const [messages, setMessages] = useState<ChatMessage[]>(session)
  addReply = (id, text) =>
    setMessages((all) => [
      ...all,
      { id, role: 'assistant', content: null, parts: [{ kind: 'text', text }] },
    ])
  return (
    <SessionView
      sessionKey="bench"
      messages={messages}
      onSend={async () => true}
      flush
      foldEveryRun
      find
      pinPrompt
      workingIndicator={false}
    />
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <UIProvider>
    <StoryChat adapter={adapter} conversationId="conv-1">
      <div style={{ height: '100dvh' }}>
        <ChatLayout sidebarMode="auto">
          <Session />
        </ChatLayout>
      </div>
    </StoryChat>
  </UIProvider>,
)
Object.assign(window, {
  openFind: () => document.dispatchEvent(new Event(FIND_IN_TRANSCRIPT_EVENT)),
  addReply: (id: string, text: string) => addReply(id, text),
})
