import type { Meta, StoryObj } from '@storybook/react-vite'
import { useMemo, useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { onDemand } from '../../../components/onDemand'
import { TabPanel, Tabs } from '../../../components/Tabs'
import { parseSubagentNotice, subagentDeliveryLine } from '../../agent/transcript'
import {
  makeAgentTurn,
  makeApprovalPart,
  makeEditDiffPart,
  makeImageAttachments,
  makeMessage,
  makeStaticAdapter,
  makeSubagentParts,
  makeTodoSnapshot,
  makeToolCallPart,
  makeWriteFilePart,
  StoryChat,
  useStreamedText,
} from '../../stories/harness'
import { defaultChatStrings } from '../../strings'
import type {
  ApprovalAnswerValue,
  ChatMessage,
  MessagePart,
  ToolCallPart,
  ToolCallStatus,
  ToolDecision,
} from '../../types'
import ActivityLine from './ActivityLine'
import AgentMessageParts, {
  ApprovalBlockLoader,
  type ApprovalBlockModule,
  ExpandAllProvider,
} from './AgentMessageParts'
import { CommandOutputLoader, type LogViewerModule } from './CommandOutput'

const meta: Meta = {
  title: 'Chat/Agent transcript',
  component: AgentMessageParts,
  parameters: { layout: 'fullscreen' },
  // The transcript reads on the thread's panel and in its column, not across
  // the whole canvas.
  decorators: [
    (Story) => (
      <div style={{ minHeight: '100dvh', background: 'var(--theme-panel-bg)' }}>
        <div style={{ maxWidth: '50rem', margin: '0 auto', padding: '2.5rem 2rem' }}>
          <Story />
        </div>
      </div>
    ),
  ],
}

export default meta

const logAnswer = (id: string, answer: unknown) => console.info('[approval answer]', id, answer)

export const ToolCall: StoryObj<{
  name: string
  status: ToolCallStatus
  resultLines: number
  argChars: number
}> = {
  args: { name: 'Bash', status: 'ok', resultLines: 6, argChars: 0 },
  argTypes: {
    name: {
      control: 'select',
      options: ['Bash', 'GrepSearch', 'ReadFile', 'GlobSearch', 'WebFetch'],
    },
    status: { control: 'inline-radio', options: ['running', 'ok', 'error'] },
    resultLines: { control: { type: 'range', min: 0, max: 60 } },
    argChars: {
      control: { type: 'range', min: 0, max: 600 },
      description: 'Pad args to exercise elision',
    },
  },
  render: (args) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [makeToolCallPart(args)],
      })}
    />
  ),
}

function estimatePresentation(part: ToolCallPart, message?: ChatMessage) {
  return {
    label: part.name === 'estimate_cost' ? 'Estimated resource cost' : 'Create resource',
    open:
      part.name !== 'estimate_cost' ||
      !message?.parts?.some((p) => p.kind === 'tool_call' && p.name === 'create_resource'),
  }
}

export const ContextualResult: StoryObj<{ awaitingApproval: boolean }> = {
  args: { awaitingApproval: false },
  argTypes: { awaitingApproval: { control: 'boolean' } },
  render: ({ awaitingApproval }) => (
    <StoryChat
      config={{
        slots: {
          toolPresentation: estimatePresentation,
          toolRenderers: {
            estimate_cost: () => <p>Estimated running cost: $0.21 per hour.</p>,
            create_resource: () => (
              <div className="space-y-2 rounded-md border theme-border p-3">
                <p>Estimated running cost: $0.21 per hour.</p>
                <p>Review the resource before allowing creation.</p>
              </div>
            ),
          },
        },
      }}
    >
      <AgentMessageParts
        message={makeMessage({
          content: null,
          parts: [
            {
              ...makeToolCallPart(),
              id: 'estimate',
              name: 'estimate_cost',
              args: '{}',
              result: '{"hourly":0.21}',
            },
            ...(awaitingApproval
              ? [
                  {
                    ...makeToolCallPart({ status: 'waiting' }),
                    id: 'create',
                    name: 'create_resource',
                    args: '{}',
                  },
                ]
              : []),
          ],
        })}
      />
    </StoryChat>
  ),
}

export const ContextualResultBeforeApproval: typeof ContextualResult = {
  ...ContextualResult,
  args: { awaitingApproval: true },
}

function BackgroundOffer({ part }: { part: ToolCallPart }) {
  return part.status === 'running' ? (
    <button
      type="button"
      className="text-[13px] theme-muted-text hover:theme-text"
      onClick={() => console.info('[move to background]', part.id)}
    >
      (ctrl+b to run in background)
    </button>
  ) : null
}

export const ToolFooter: StoryObj<{ status: ToolCallStatus; foldEveryRun: boolean }> = {
  name: 'Host footer under a call',
  args: { status: 'running', foldEveryRun: true },
  argTypes: {
    status: { control: 'inline-radio', options: ['running', 'ok', 'error'] },
    foldEveryRun: {
      description: 'A call with a footer still folds into its run; a running one shows below it',
    },
  },
  render: ({ status, foldEveryRun }) => (
    <StoryChat config={{ slots: { toolFooters: { Bash: BackgroundOffer } } }}>
      <AgentMessageParts
        foldEveryRun={foldEveryRun}
        message={makeMessage({
          content: null,
          parts: [
            {
              ...makeToolCallPart({ name: 'ReadFile', resultLines: 4 }),
              args: JSON.stringify({ path: 'internal/server/server.go' }),
            },
            makeToolCallPart({ command: 'go test ./...', status, resultLines: 3 }),
          ],
        })}
      />
    </StoryChat>
  ),
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

export const Decisions: StoryObj = {
  render: () => {
    const decided: [string, ToolDecision][] = [
      [
        'sbatch --partition=compute run_benchmark.sh',
        { status: 'approved', by: 'user', name: 'ana', at: minutesAgo(2) },
      ],
      [
        'rm -rf /scratch/old-runs',
        { status: 'denied', by: 'user', name: 'bob', at: minutesAgo(5) },
      ],
      // Its hidden characters are marked in the call and in the action under who decided it.
      [
        `echo ${String.fromCodePoint(0x202e)}olleh${String.fromCodePoint(0x202c)}`,
        {
          status: 'denied',
          by: 'user',
          name: 'bob',
          at: minutesAgo(6),
          action: `echo ${String.fromCodePoint(0x202e)}olleh${String.fromCodePoint(0x202c)}`,
        },
      ],
      [
        'ls /scratch/runs',
        {
          status: 'approved',
          by: 'auto-reviewer',
          at: minutesAgo(9),
          note: 'directory whitelisted for session',
          action: 'ls /scratch/runs',
        },
      ],
      [
        'scancel --user=ana',
        {
          status: 'denied',
          by: 'auto-reviewer',
          at: minutesAgo(12),
          reason: 'Cancels every job the user owns; the request was to cancel one benchmark job.',
        },
      ],
      [
        'kubectl delete ns staging',
        { status: 'timed_out', by: 'auto-reviewer', at: minutesAgo(20) },
      ],
      ['squeue -u ana', { status: 'expired', by: 'user', at: minutesAgo(70) }],
    ]
    return (
      <AgentMessageParts
        message={makeMessage({
          content: null,
          parts: decided.map(([command, decision]) => ({
            ...makeToolCallPart({
              command,
              resultLines: 2,
              status: decision.status === 'approved' ? 'ok' : 'error',
            }),
            ...(decision.status === 'approved' ? {} : { result: 'The call did not run.' }),
            decision,
          })),
        })}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Allowed by ana')).toBeVisible()
    await expect(canvas.getByText('Denied by bob')).toBeVisible()
  },
}

export const ToolCallRun: StoryObj<{ calls: number; failLast: boolean }> = {
  name: 'Consecutive tool calls',
  args: { calls: 5, failLast: false },
  argTypes: {
    calls: { control: { type: 'range', min: 2, max: 12 } },
    failLast: { description: 'A failed member must never fold into a rollup' },
  },
  render: ({ calls, failLast }) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: Array.from({ length: calls }, (_, i) =>
          makeToolCallPart({
            ...((['GrepSearch', 'ReadFile', 'GlobSearch'] as const)[i % 3] === undefined
              ? {}
              : {
                  name: (['GrepSearch', 'ReadFile', 'GlobSearch'] as const)[i % 3],
                }),
            status: failLast && i === calls - 1 ? 'error' : 'ok',
            resultLines: 3 + (i % 4),
          }),
        ),
      })}
    />
  ),
}

const REPEATED_TOOLS = ['EditFile', 'WriteFile', 'ReadFile', 'Bash'] as const
type RepeatedTool = (typeof REPEATED_TOOLS)[number]

function repeatedCall(tool: RepeatedTool, i: number, failed: boolean, path: string): ToolCallPart {
  const calls: Record<RepeatedTool, { args: object; ok: string; error: string }> = {
    EditFile: {
      args: { path, old_string: `const retries = ${i}`, new_string: `const retries = ${i + 1}` },
      ok: `Edited ${path}`,
      error: `Error: old_string not found in ${path}`,
    },
    WriteFile: {
      args: { path, content: `package server\n\nconst retries = ${i + 1}\n` },
      ok: `Wrote 3 lines to ${path}`,
      error: `Error: permission denied: ${path}`,
    },
    ReadFile: {
      args: { path },
      ok: 'package server\n\nconst retries = 3',
      error: `Error: no such file: ${path}`,
    },
    Bash: {
      args: { command: `go test ./internal/server/ -run TestRetry${i + 1}` },
      ok: 'ok  \tinternal/server\t0.41s',
      error: 'FAIL\tinternal/server\t0.38s\nExit code: 1',
    },
  }
  const call = calls[tool]
  return {
    kind: 'tool_call',
    id: `repeated-${i}`,
    name: tool,
    args: JSON.stringify(call.args),
    status: failed ? 'error' : 'ok',
    result: failed ? call.error : call.ok,
  }
}

export const RepeatedCalls: StoryObj<{
  tool: RepeatedTool
  calls: number
  failed: number
  samePath: boolean
}> = {
  name: 'Repeated calls to one tool',
  args: { tool: 'EditFile', calls: 4, failed: 1, samePath: false },
  argTypes: {
    tool: { control: 'select', options: [...REPEATED_TOOLS] },
    calls: { control: { type: 'range', min: 2, max: 12 } },
    failed: {
      control: { type: 'range', min: 0, max: 12 },
      description:
        'Failures land between successes first: reads and commands that succeed back to back fold into a summary of the run instead of this row. When every call failed, the row says the tool failed.',
    },
    samePath: { description: 'Writes and reads count files, so calls to one file count once' },
  },
  render: ({ tool, calls, failed, samePath }) => {
    const odd = Array.from({ length: Math.floor(calls / 2) }, (_, i) => i * 2 + 1)
    const even = Array.from({ length: Math.ceil(calls / 2) }, (_, i) => i * 2).reverse()
    const failing = new Set([...odd, ...even].slice(0, failed))
    return (
      <AgentMessageParts
        message={makeMessage({
          content: null,
          parts: Array.from({ length: calls }, (_, i) =>
            repeatedCall(
              tool,
              i,
              failing.has(i),
              samePath ? 'internal/server/server.go' : `internal/server/retry${i + 1}.go`,
            ),
          ),
        })}
      />
    )
  },
}

export const ReviewedRun: StoryObj = {
  name: 'Reviewed calls in a run',
  render: () => {
    const allowed: ToolDecision = {
      status: 'approved',
      by: 'auto-reviewer',
      at: minutesAgo(1),
      reason: 'Read-only listing inside the workspace.',
    }
    return (
      <AgentMessageParts
        message={makeMessage({
          content: null,
          parts: [
            {
              ...makeToolCallPart({ name: 'GrepSearch', resultLines: 3 }),
              args: JSON.stringify({ pattern: 'retention' }),
            },
            { ...makeToolCallPart({ command: 'ls -la runs/', resultLines: 4 }), decision: allowed },
            {
              ...makeToolCallPart({ name: 'ReadFile', resultLines: 5 }),
              args: JSON.stringify({ path: 'runs/README.md' }),
            },
            {
              ...makeToolCallPart({ command: 'du -sh runs/*', resultLines: 2 }),
              decision: allowed,
            },
            {
              ...makeToolCallPart({ command: 'rm -rf /scratch/old-runs', status: 'error' }),
              result: 'The call did not run.',
              decision: {
                status: 'denied',
                by: 'auto-reviewer',
                at: minutesAgo(1),
                reason: 'Deleting shared scratch was not asked for.',
              },
            },
            {
              ...makeToolCallPart({ name: 'GlobSearch', resultLines: 2 }),
              args: JSON.stringify({ pattern: 'runs/**/*.log' }),
            },
            {
              ...makeToolCallPart({ name: 'ReadFile', resultLines: 3 }),
              args: JSON.stringify({ path: 'runs/cleanup.sh' }),
            },
          ],
        })}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Denied by the auto-reviewer')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: /ran 2 shell commands/ }))
    await expect(canvas.getAllByText('Allowed by the auto-reviewer')[0]).toBeVisible()
  },
}

const LONG_COMMAND = [
  'set -euo pipefail',
  'export GOFLAGS=-count=1',
  'for pkg in ./internal/server/ ./internal/store/ ./internal/raft/; do',
  '  echo "== $pkg"',
  '  go test "$pkg" -run \'TestPartition|TestRebalance|TestLeaderElection|TestSnapshotRestore|TestCompaction|TestMembershipChange\' -timeout 120s 2>&1 | tail -5',
  'done',
  'go vet ./internal/...',
  'staticcheck ./internal/...',
  'git status --short',
  'git diff --stat',
  'echo "partition suite done"',
  'date -u +%FT%TZ',
  'du -sh ~/.cache/go-build',
].join('\n')

export const EveryRunFolded: StoryObj<{
  failed: boolean
  running: boolean
  approved: boolean
  secondsRunning: number
  longCommand: boolean
}> = {
  name: 'Every run folded',
  args: { failed: true, running: false, approved: true, secondsRunning: 57, longCommand: false },
  argTypes: {
    longCommand: {
      description:
        'The last command is a script past 10 lines: running, it hangs cut, saying how many more lines open with the run',
    },
    failed: {
      description:
        'A failed call folds with the rest, with no success mark on the row; once the run is done, its line counts it',
    },
    running: {
      description:
        'The line reads as under way and the command hangs under it, dim until the pointer is on it; a click opens the run',
    },
    approved: { description: 'The auto-reviewer approved the last command, a row under its call' },
    secondsRunning: {
      control: { type: 'range', min: 0, max: 600 },
      description:
        'How long the running command has run (the call’s startedAt); the line shows it from 2 seconds',
    },
  },
  render: ({ failed, running, approved, secondsRunning, longCommand }) => (
    <AgentMessageParts
      key={`${running}-${secondsRunning}`}
      foldEveryRun
      message={makeMessage({
        content: null,
        parts: [
          {
            ...makeToolCallPart({ name: 'ReadFile', status: 'ok', resultLines: 4 }),
            args: JSON.stringify({ path: 'internal/server/server.go' }),
          },
          makeToolCallPart({
            command: 'go vet ./internal/server/',
            status: failed ? 'error' : 'ok',
            resultLines: 3,
          }),
          {
            ...makeToolCallPart({
              command: longCommand
                ? LONG_COMMAND
                : 'go test ./internal/server/ -run TestPartition -count=1 2>&1 | tail -5',
              status: running ? 'running' : 'ok',
              resultLines: 2,
            }),
            ...(running
              ? { startedAt: new Date(Date.now() - secondsRunning * 1000).toISOString() }
              : {}),
            ...(approved
              ? { decision: { status: 'approved', by: 'auto-reviewer', at: minutesAgo(0) } }
              : {}),
          },
        ],
      })}
    />
  ),
}

export const EditDiff: StoryObj<{ startLine: number }> = {
  args: { startLine: 31 },
  argTypes: { startLine: { control: { type: 'number', min: 1 } } },
  render: ({ startLine }) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [makeEditDiffPart({ startLine }), makeWriteFilePart()],
      })}
    />
  ),
}

export const LargeEditDiff: StoryObj<{ lines: number }> = {
  name: 'Edit too large to diff exactly',
  args: { lines: 5000 },
  argTypes: {
    lines: {
      control: { type: 'range', min: 1000, max: 50000, step: 1000 },
      description: 'Lines rewritten, each one changed',
    },
  },
  render: ({ lines }) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [makeEditDiffPart({ startLine: 1, rewriteLines: lines })],
      })}
    />
  ),
}

export const Subagents: StoryObj<{ count: number }> = {
  args: { count: 3 },
  argTypes: { count: { control: { type: 'range', min: 1, max: 8 } } },
  render: ({ count }) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: makeSubagentParts({ count }),
      })}
    />
  ),
}

export const Approvals: StoryObj<{
  kind: 'confirm' | 'ask'
  resolved: boolean
  multiSelect: boolean
  subject: 'command' | 'code' | 'path' | 'call'
  namedDirectory: boolean
  questions: number
  chat: boolean
}> = {
  args: {
    kind: 'confirm',
    resolved: false,
    multiSelect: false,
    subject: 'command',
    namedDirectory: false,
    questions: 1,
    chat: false,
  },
  argTypes: {
    kind: { control: 'inline-radio', options: ['confirm', 'ask'] },
    subject: { control: 'inline-radio', options: ['command', 'code', 'path', 'call'] },
    namedDirectory: { control: 'boolean', if: { arg: 'subject', eq: 'path' } },
    questions: { control: { type: 'range', min: 1, max: 4 } },
  },
  render: (args) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [makeApprovalPart(args)],
      })}
      onApprovalAnswer={logAnswer}
    />
  ),
}

// A host that sends the answer somewhere slow returns a promise: the answer chosen is marked
// and the rest turn off until it settles, so a second press sends nothing. Here it never does.
export const ApprovalBeingSent: StoryObj<{ kind: 'confirm' | 'ask' }> = {
  args: { kind: 'confirm' },
  argTypes: { kind: { control: 'inline-radio', options: ['confirm', 'ask'] } },
  render: (args) => (
    <AgentMessageParts
      message={makeMessage({ content: null, parts: [makeApprovalPart(args)] })}
      onApprovalAnswer={(id, answer) => {
        logAnswer(id, answer)
        return new Promise(() => {})
      }}
    />
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    if (args.kind === 'ask') {
      await userEvent.click(canvas.getAllByRole('button', { pressed: false })[0] as HTMLElement)
    }
    const chosen = canvas.getByRole('button', {
      name: args.kind === 'confirm' ? /^Yes, allow/ : 'Send',
    })
    await userEvent.click(chosen)
    await expect(chosen).toBeDisabled()
    await expect(chosen.parentElement).toHaveAttribute('aria-busy', 'true')
  },
}

// A path confirm whose directory option says which directory it opens.
export const ApprovalNamingItsDirectory: typeof Approvals = {
  ...Approvals,
  args: { ...Approvals.args, subject: 'path', namedDirectory: true },
}

// A command whose bidi control would show it reordered, and a reason with a zero-width space: each
// hidden character is marked where it is and named, under a line saying how many there are, so what is
// approved is what runs.
export const ApprovalWithHiddenCharacters: StoryObj = {
  render: () => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [
          {
            ...makeApprovalPart(),
            command: `rm -rf ./build/${String.fromCodePoint(0x202e)}gnp.daolpu${String.fromCodePoint(0x202c)}`,
            reason: `Command deletes${String.fromCodePoint(0x200b)} files`,
          },
        ],
      })}
      onApprovalAnswer={logAnswer}
    />
  ),
}

// Hidden characters outside an approval: a reasoning heading, a call's row, a notice, a to-do item, a
// warning and an error each mark theirs, tinted and named for a screen reader.
export const HiddenCharactersAcrossTheTranscript: StoryObj = {
  render: () => {
    const rlo = String.fromCodePoint(0x202e)
    const pdf = String.fromCodePoint(0x202c)
    return (
      <AgentMessageParts
        message={makeMessage({
          content: null,
          parts: [
            {
              kind: 'reasoning',
              text: `# Clean the ${rlo}ehcac${pdf}\nChecking what the cache holds.`,
            },
            {
              kind: 'tool_call',
              id: 'hidden-row',
              name: 'Bash',
              args: JSON.stringify({ command: `echo ${rlo}olleh${pdf}` }),
              status: 'ok',
              result: 'hello',
            },
            { kind: 'notice', text: `! ls ./${rlo}atad${pdf}` },
            {
              kind: 'todo_snapshot',
              todos: [{ content: `Delete ./${rlo}atad${pdf}`, status: 'pending' }],
            },
            { kind: 'warning', text: `Skipped ./${rlo}atad${pdf}` },
            { kind: 'error', text: `Couldn't read ./${rlo}atad${pdf}` },
          ],
        })}
      />
    )
  },
}

// Questions, options, previews (written out or as a character reference) and a tab's header with hidden
// characters, marked and named as a confirm's are.
export const AskWithHiddenCharacters: StoryObj = {
  render: () => {
    const rlo = String.fromCodePoint(0x202e)
    const ask = makeApprovalPart({ kind: 'ask' })
    return (
      <AgentMessageParts
        message={makeMessage({
          content: null,
          parts: [
            {
              ...ask,
              questions: [
                {
                  question: `Delete ./${rlo}atad before the run?`,
                  header: 'Cleanup',
                  options: [
                    {
                      label: `Delete ./${rlo}atad`,
                      description: 'Frees the space the run needs.',
                      preview: `rm -rf ./${rlo}atad`,
                    },
                    { label: 'Keep it', preview: '```\n&#x202E;atad stays\n```' },
                  ],
                },
                {
                  question: 'Which branch?',
                  header: `Bra${rlo}nch`,
                  options: [{ label: 'main' }, { label: 'canary' }],
                },
              ],
            },
          ],
        })}
        onApprovalAnswer={logAnswer}
      />
    )
  },
}

// Answered approvals keep their marks: a confirm's answer, and an ask's question, the option picked and
// the notes given with it.
export const AnsweredWithHiddenCharacters: StoryObj = {
  render: () => {
    const rlo = String.fromCodePoint(0x202e)
    return (
      <AgentMessageParts
        message={makeMessage({
          content: null,
          parts: [
            {
              kind: 'approval',
              id: 'answered-confirm',
              approvalKind: 'confirm',
              resolved: true,
              answer: `Allowed ./${rlo}atad`,
            },
            {
              kind: 'approval',
              id: 'answered-ask',
              approvalKind: 'ask',
              resolved: true,
              questions: [
                {
                  question: `Delete ./${rlo}atad?`,
                  header: 'Cleanup',
                  options: [{ label: `Delete ./${rlo}atad` }, { label: 'Keep it' }],
                },
              ],
              answers: [{ picked: [`Delete ./${rlo}atad`], notes: `after the ${rlo}pukcab` }],
            },
          ],
        })}
      />
    )
  },
}

// A path confirm whose directory button hides a character: the one mark there is the one the warning counts.
export const ApprovalWithAHiddenDirectory: StoryObj = {
  render: () => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [
          {
            ...makeApprovalPart({ subject: 'path', namedDirectory: true }),
            allowDirectoryLabel: `Yes, and allow /srv/${String.fromCodePoint(0x202e)}atad for the session`,
          },
        ],
      })}
      onApprovalAnswer={logAnswer}
    />
  ),
}

// Code with a lone carriage return, which an interpreter reads as the end of a line: what follows it
// would run, though it reads as part of a comment.
export const CodeApprovalWithAControlCharacter: StoryObj = {
  render: () => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [
          {
            ...makeApprovalPart({ subject: 'code' }),
            command: "df.describe()  # summary\rimport os; os.system('rm -rf ~')",
          },
        ],
      })}
      onApprovalAnswer={logAnswer}
    />
  ),
}

// Denying with a reason: the field takes focus, says what it is for, and Enter
// sends it.
export const ApprovalFeedback: StoryObj<{ kind: 'confirm' | 'ask' }> = {
  args: { kind: 'confirm' },
  argTypes: { kind: { control: 'inline-radio', options: ['confirm', 'ask'] } },
  render: (args) => (
    <AgentMessageParts
      message={makeMessage({ content: null, parts: [makeApprovalPart(args)] })}
      onApprovalAnswer={logAnswer}
    />
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      args.kind === 'confirm'
        ? canvas.getByRole('button', { name: /provide feedback/ })
        : canvas.getByRole('textbox', { name: 'Your answer' }),
    )
    const field = canvas.getByRole('textbox')
    await expect(field).toHaveFocus()
    await userEvent.type(
      field,
      args.kind === 'confirm' ? 'Scale the deployment to zero instead' : 'Only the failed shards',
    )
  },
}

// Settles the card on an answer, as a host does.
function AskRoundTrip({
  questions,
  multiSelect,
  previews = false,
  withNavigation = false,
}: {
  questions: number
  multiSelect: boolean
  previews?: boolean
  withNavigation?: boolean
}) {
  const ask = useMemo(
    () => makeApprovalPart({ kind: 'ask', questions, multiSelect, previews }),
    [questions, multiSelect, previews],
  )
  const [answer, setAnswer] = useState<ApprovalAnswerValue | null>(null)
  const message = useMemo(() => {
    const part =
      answer?.kind === 'ask'
        ? {
            ...ask,
            resolved: true,
            answers: answer.answers,
            ...(answer.chat ? { chat: true } : {}),
          }
        : ask
    return makeMessage({ content: null, parts: [part] })
  }, [ask, answer])
  const transcript = (
    <AgentMessageParts
      message={message}
      onApprovalAnswer={(id, value) => {
        logAnswer(id, value)
        setAnswer(value)
      }}
    />
  )
  if (!withNavigation) {
    return transcript
  }
  return (
    <Tabs
      label="Sessions"
      items={[
        { value: 'retry', label: 'Retry failed tests' },
        { value: 'summary', label: 'Update tool summaries' },
      ]}
    >
      <TabPanel value="retry">{transcript}</TabPanel>
      <TabPanel value="summary">
        <AgentMessageParts message={makeMessage({ content: null, parts: [makeTodoSnapshot()] })} />
      </TabPanel>
    </Tabs>
  )
}

export const AskDraft: StoryObj = {
  render: () => <AskRoundTrip questions={3} multiSelect={false} withNavigation />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /Shard 4/ }))
    await userEvent.click(canvas.getByRole('button', { name: /Hosted/ }))
    const field = await canvas.findByPlaceholderText('Type your answer…')
    await userEvent.type(field, 'Check the runner logs first')
    await userEvent.click(canvas.getByRole('tab', { name: 'Update tool summaries' }))
    await waitFor(() => expect(field).not.toBeInTheDocument())
    await userEvent.click(canvas.getByRole('tab', { name: 'Retry failed tests' }))
    await expect(await canvas.findByPlaceholderText('Type your answer…')).toHaveValue(
      'Check the runner logs first',
    )
  },
}

// A lone question: a pick only chooses, and Send sends it; on a single-select one, the pick's card
// opens its notes from Add notes or N.
export const AskQuestion: StoryObj<{ multiSelect: boolean }> = {
  args: { multiSelect: false },
  render: ({ multiSelect }) => <AskRoundTrip questions={1} multiSelect={multiSelect} />,
  play: async ({ canvasElement, args }) => {
    if (args.multiSelect) {
      return
    }
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /Shard 4/ }))
    await userEvent.keyboard('n')
    await userEvent.type(canvas.getByRole('textbox', { name: 'Notes' }), 'Only the flaky jobs')
  },
}

// Several questions, one tab each; a pick or Enter moves on.
export const AskQuestions: StoryObj<{ questions: number; multiSelect: boolean }> = {
  args: { questions: 4, multiSelect: false },
  argTypes: { questions: { control: { type: 'range', min: 2, max: 4 } } },
  render: (args) => <AskRoundTrip {...args} />,
  play: async ({ canvasElement, args }) => {
    if (args.multiSelect || args.questions < 3) {
      return
    }
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /Shard 4/ }))
    await expect(canvas.getByRole('tab', { name: 'Runners' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await userEvent.click(canvas.getByRole('button', { name: /Hosted/ }))
    await userEvent.type(
      await canvas.findByPlaceholderText('Type your answer…'),
      'Only the failed shards{Enter}',
    )
  },
}

// The pane follows focus or a resting pointer, and stacks in a narrow card.
export const AskPreviews: StoryObj<{ questions: number }> = {
  args: { questions: 1 },
  argTypes: { questions: { control: { type: 'range', min: 1, max: 4 } } },
  render: ({ questions }) => <AskRoundTrip questions={questions} multiSelect={false} previews />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.hover(canvas.getByRole('button', { name: /Shard 12/ }))
    await expect(
      await canvas.findByRole('region', { name: 'Preview: Shard 12' }),
    ).toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: /Shard 12/ }))
    await userEvent.click(canvas.getByRole('button', { name: 'Add notes' }))
    await userEvent.type(canvas.getByRole('textbox', { name: 'Notes' }), 'Only the flaky jobs')
  },
}

// An ask the reader can't answer here: someone else's, or one the card can't read.
export const AskReadOnly: StoryObj<{ questions: number; waitingOn: string }> = {
  args: { questions: 2, waitingOn: 'Dana' },
  argTypes: { questions: { control: { type: 'range', min: 0, max: 4 } } },
  render: ({ questions, waitingOn }) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [
          {
            ...makeApprovalPart({ kind: 'ask', questions }),
            ...(waitingOn ? { waitingOn } : {}),
          },
        ],
      })}
    />
  ),
}

// Each answer sits under its question as the reader's reply; with no question the card can read, the answers stand alone.
export const AskAnswered: StoryObj<{
  questions: number
  chat: boolean
  notes: boolean
  longAnswer: boolean
}> = {
  args: { questions: 2, chat: false, notes: true, longAnswer: false },
  argTypes: { questions: { control: { type: 'range', min: 0, max: 4 } } },
  render: (args) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [makeApprovalPart({ kind: 'ask', resolved: true, ...args })],
      })}
    />
  ),
}

export const TodoChecklist: StoryObj<{ pending: number; completed: number }> = {
  args: { pending: 2, completed: 2 },
  argTypes: {
    pending: { control: { type: 'range', min: 0, max: 8 } },
    completed: { control: { type: 'range', min: 0, max: 8 } },
  },
  render: (args) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [makeTodoSnapshot(args)],
      })}
    />
  ),
}

const longWordDetail =
  'Every hour, read the run log (./report --fields id,name,status,owner,created_at,updated_at,started_at,ended_at,exit_code) and say which runs failed since the last check.'

export const Notices: StoryObj = {
  render: () => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [
          { kind: 'notice', text: 'Session resumed from checkpoint.' },
          { kind: 'warning', text: 'Hook rewrote the tool arguments.' },
          { kind: 'error', text: 'The provider returned a 429; retrying.' },
          // A word too long for the column wraps rather than running past it, open or folded.
          { kind: 'notice', text: '! ./report', detail: longWordDetail, open: true },
          { kind: 'notice', text: '✻ Started by scheduled task a82adb24', detail: longWordDetail },
        ],
      })}
    />
  ),
}

const longThought = [
  '**Planning responsive layout for long settings**',
  'The menu hard-codes a 24-cell label column, so long labels spill.',
  '**Investigating git branch mismatch**',
  'The session reported the feature branch but the checkout is on canary.',
  '**Refining note wrapping and styling approach**',
  'Wrap at the label edge and indent continuation lines.',
].join('\n\n')

function LiveReasoning({
  text,
  live,
  streamMs,
  timed,
  foldEveryRun,
}: {
  text: string
  live: boolean
  streamMs: number
  timed: boolean
  foldEveryRun: boolean
}) {
  const streamed = useStreamedText(text, live ? streamMs : 1)
  const streaming = live && !streamed.done
  return (
    <AgentMessageParts
      foldEveryRun={foldEveryRun}
      message={makeMessage({
        role: 'assistant',
        content: null,
        parts: [
          {
            kind: 'reasoning',
            text: live ? streamed.text : text,
            ...(streaming || !timed ? {} : { durationMs: streamMs }),
          },
          ...(streaming
            ? []
            : [{ kind: 'text' as const, text: 'Wrapped the labels and indented continuations.' }]),
        ],
      })}
      isStreaming={streaming}
    />
  )
}

// The thought streams in as its latest lines, with no label of its own beside
// the activity line, then folds to a label once the answer starts. Remount to
// replay.
export const Reasoning: StoryObj<{
  live: boolean
  headings: boolean
  streamMs: number
  timed: boolean
  foldEveryRun: boolean
}> = {
  args: { live: true, headings: true, streamMs: 6000, timed: true, foldEveryRun: false },
  argTypes: {
    streamMs: { control: { type: 'range', min: 1000, max: 20000, step: 500 } },
    timed: {
      description: 'Off for a thought resumed from a session that did not record how long it took',
    },
    foldEveryRun: {
      description: 'Drawn as a terminal does: the whole thought shows while it streams',
    },
  },
  render: ({ live, headings, streamMs, timed, foldEveryRun }) => (
    <LiveReasoning
      // Remounts on any change so the stream starts over.
      key={`${live}-${headings}-${streamMs}-${timed}-${foldEveryRun}`}
      live={live}
      streamMs={streamMs}
      timed={timed}
      foldEveryRun={foldEveryRun}
      text={
        headings
          ? longThought
          : 'The locator resolves but stays invisible. Checking what gates the form.'
      }
    />
  ),
}

const REJECTED = (feedback: string) =>
  `The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n${feedback}`
const UNATTENDED =
  'Permission for this tool use was denied. It requires approval, and this session has no approval surface — nobody can answer a permission prompt here — so it was denied automatically. What required approval: rm -rf build'

export const CallsThatDidNotRun: StoryObj<{ feedback: string; failedLines: number }> = {
  name: 'Declined, unattended, stopped and failed calls',
  args: { feedback: 'keep the old name', failedLines: 20 },
  argTypes: { failedLines: { control: { type: 'range', min: 1, max: 40 } } },
  render: ({ feedback, failedLines }) => {
    const edit = makeEditDiffPart()
    const editArgs = (path: string, oldText: string, newText: string) =>
      JSON.stringify({ path, old_string: oldText, new_string: newText })
    const blocks: MessagePart[] = [
      {
        ...edit,
        args: editArgs('internal/server/server.go', 'idle = 60\n', 'idle = 90\n'),
        result: REJECTED(feedback),
      },
      { ...makeToolCallPart({ name: 'ReadFile' }), result: REJECTED('') },
      { ...makeToolCallPart({ command: 'rm -rf build' }), status: 'error', result: UNATTENDED },
      {
        ...makeToolCallPart({ command: 'sleep 600' }),
        result: 'The user interrupted Bash before it finished.',
      },
      {
        ...makeToolCallPart({ command: 'make test' }),
        status: 'error',
        result: `${Array.from({ length: failedLines }, (_, i) => `FAIL case_${i + 1}`).join('\n')}\nExit code: 2`,
      },
      {
        ...edit,
        args: editArgs('plans/rollout.md', '- [ ] ship\n', '- [x] ship\n'),
        result: 'Edited plans/rollout.md',
        foldDiff: true,
      },
      {
        ...edit,
        args: editArgs('internal/server/server.go', 'retries = 1\n', 'retries = 3\n'),
        result: 'Edited internal/server/server.go',
        argsRewritten: true,
      },
    ]
    // One message each, so no block folds into its neighbors.
    return (
      <div>
        {blocks.map((part, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
          <AgentMessageParts key={i} message={makeMessage({ content: null, parts: [part] })} />
        ))}
      </div>
    )
  },
}

export const SubagentOutcomes: StoryObj<{ reviewing: number; launched: number }> = {
  name: 'Subagent outcomes',
  args: { reviewing: 1, launched: 3 },
  argTypes: {
    reviewing: { control: { type: 'range', min: 0, max: 4 } },
    launched: { control: { type: 'range', min: 1, max: 6 } },
  },
  render: ({ reviewing, launched }) => (
    <AgentMessageParts
      message={makeMessage({
        content: null,
        parts: [
          {
            kind: 'subagent',
            id: 'a1',
            status: 'running',
            description: 'Audit the config loader',
            actions: ['Read config.go'],
            reviewing,
          },
          {
            kind: 'subagent',
            id: 'a2',
            status: 'failed',
            description: 'Rerun the flaky suite',
            interrupted: true,
            summary: '4 tool uses',
          },
          {
            kind: 'subagent',
            id: 'a3',
            status: 'done',
            description: 'Summarize the PR',
            summary: '1 tool use',
            report: '## Findings\n\nThe PR changes the retry budget only.',
          },
          ...[
            'Sweep logs',
            'Profile startup',
            'Check links',
            'Scan deps',
            'Lint docs',
            'Map routes',
          ]
            .slice(0, launched)
            .map(
              (description, i): MessagePart => ({
                kind: 'subagent',
                id: `bg-${i}`,
                status: 'running',
                background: true,
                description,
                color:
                  (['blue', 'green', 'purple', 'orange', 'cyan', 'pink'] as const)[i] ?? 'blue',
              }),
            ),
        ],
      })}
    />
  ),
}

const notice = (raw: string): MessagePart => {
  const n = parseSubagentNotice(raw)
  if (!n) {
    return { kind: 'notice', text: raw }
  }
  // A monitor's lines are a script's output, which Markdown would reflow.
  const detail = n.monitor && n.body ? `\`\`\`\n${n.body}\n\`\`\`` : n.body
  return { kind: 'notice', text: subagentDeliveryLine(n), ...(detail ? { detail } : {}) }
}

export const TranscriptExtras: StoryObj = {
  name: 'Images, command output, plans and background notices',
  render: () => <TranscriptExtrasExample />,
}

function TranscriptExtrasExample() {
  // A chat whose adapter serves attachments, so a call's pictures open at full size.
  const adapter = useMemo(() => makeStaticAdapter({ attachments: true }), [])
  return (
    <StoryChat adapter={adapter}>
      <AgentMessageParts
        message={makeMessage({
          content: null,
          parts: [
            { kind: 'image', images: makeImageAttachments().slice(0, 2) },
            {
              kind: 'notice',
              text: '! git status --short',
              detail: '```\n M go.mod\n?? notes.md\n```',
              open: true,
            },
            {
              kind: 'approval',
              id: 'plan',
              approvalKind: 'plan',
              plan: '## Plan\n\n1. Raise the retry budget.\n2. Add a test for the second retry.',
              resolved: true,
              answer: 'Approved',
              canAllowDirectory: false,
            },
            notice(
              '[Background subagent task-2 (Audit the config loader) completed after 2m59s]\nNo issues found.',
            ),
            notice(
              '[Background subagent task-3 (Rerun the flaky suite) failed after 41s]\nThe runner timed out.',
            ),
            notice(
              '[Message from subagent task-4 (Map routes) — it is still working]\nHalf way through.',
            ),
            notice('[Background command bash-1 (npm test) exited with code 1]'),
            {
              kind: 'notice',
              text: '✻ Conversation compacted',
              detail:
                '# Conversation summary\n\n## Purpose\nRaise the retry budget.\n\n## Next\n- Add a test for the second retry.',
            },
            {
              kind: 'tool_call',
              id: 'monitor-call',
              name: 'Monitor',
              args: JSON.stringify({
                command: 'gh pr checks 123 --watch --json name,bucket',
                description: 'CI checks',
                timeout_ms: 300_000,
              }),
              status: 'ok',
              result:
                'Monitor started · monitor-2 · timeout 5m0s\nYou will be notified on each event, and once more when it ends.',
            },
            notice('[Monitor monitor-2 (CI checks) event]\nbuild: fail\nlint: pass'),
            notice('[Monitor monitor-2 (CI checks) expired after 5m0s with 2 events delivered]'),
            notice('[Monitor monitor-3 (errors in deploy.log) exited with code 0]'),
          ],
        })}
      />
    </StoryChat>
  )
}

export const ExpandAll: StoryObj<{ expandAll: boolean }> = {
  name: 'Every block opened at once',
  args: { expandAll: true },
  argTypes: {
    expandAll: {
      description: 'Opens or closes every block at once; each still toggles on its own',
    },
  },
  render: ({ expandAll }) => (
    <ExpandAllProvider value={expandAll}>
      <AgentMessageParts message={makeAgentTurn()} foldEveryRun onApprovalAnswer={logAnswer} />
    </ExpandAllProvider>
  ),
}

/** A command opened, its output's viewer still downloading, or failing its first download and
 *  loading on Retry. */
function OpenedCommand({
  viewer,
  retryTakes = 0,
}: {
  viewer: 'downloading' | 'failsOnce'
  /** How long the download Retry starts takes, in milliseconds. */
  retryTakes?: number
}) {
  const [loader] = useState(() => {
    let tries = 0
    return onDemand<LogViewerModule>(() =>
      viewer === 'downloading'
        ? new Promise(() => {})
        : tries++ === 0
          ? Promise.reject(new Error('offline'))
          : new Promise((resolve) => setTimeout(resolve, retryTakes)).then(
              () => import('../../../logviewer/LogViewer'),
            ),
    )
  })
  const [message] = useState(() =>
    makeMessage({ content: null, parts: [makeToolCallPart({ name: 'Bash', resultLines: 8 })] }),
  )
  return (
    <CommandOutputLoader value={loader}>
      <ExpandAllProvider value>
        <AgentMessageParts message={message} />
      </ExpandAllProvider>
    </CommandOutputLoader>
  )
}

export const CommandOutputDownloading: StoryObj = {
  name: 'Command output while its viewer downloads',
  render: () => <OpenedCommand viewer="downloading" />,
}

export const CommandOutputFailed: StoryObj<{ retryTakes: number }> = {
  name: 'Command output whose viewer failed to download',
  args: { retryTakes: 1500 },
  argTypes: {
    retryTakes: {
      control: { type: 'range', min: 0, max: 5000, step: 250 },
      description:
        'How long the download Retry starts takes (ms): focus waits on the output meanwhile',
    },
  },
  render: ({ retryTakes }) => <OpenedCommand viewer="failsOnce" retryTakes={retryTakes} />,
}

/** An approval whose block is still downloading, or fails its first download and loads on Retry. */
function WaitingApproval({
  block,
  retryTakes = 0,
}: {
  block: 'downloading' | 'failsOnce'
  /** How long the download Retry starts takes, in milliseconds. */
  retryTakes?: number
}) {
  const [loader] = useState(() => {
    let tries = 0
    return onDemand<ApprovalBlockModule>(() =>
      block === 'downloading'
        ? new Promise(() => {})
        : tries++ === 0
          ? Promise.reject(new Error('offline'))
          : new Promise((resolve) => setTimeout(resolve, retryTakes)).then(
              () => import('./ApprovalBlock'),
            ),
    )
  })
  const [message] = useState(() =>
    makeMessage({
      content: null,
      parts: [makeApprovalPart()],
    }),
  )
  return (
    <ApprovalBlockLoader value={loader}>
      <AgentMessageParts message={message} onApprovalAnswer={logAnswer} />
    </ApprovalBlockLoader>
  )
}

export const ApprovalDownloading: StoryObj = {
  name: 'Approval while its block downloads',
  render: () => <WaitingApproval block="downloading" />,
}

export const ApprovalFailed: StoryObj<{ retryTakes: number }> = {
  name: 'Approval whose block failed to download',
  args: { retryTakes: 1500 },
  argTypes: {
    retryTakes: {
      control: { type: 'range', min: 0, max: 5000, step: 250 },
      description: 'How long the download Retry starts takes (ms)',
    },
  },
  render: ({ retryTakes }) => <WaitingApproval block="failsOnce" retryTakes={retryTakes} />,
}

export const FullAgentTurn: StoryObj = {
  render: () => <AgentMessageParts message={makeAgentTurn()} onApprovalAnswer={logAnswer} />,
}

export const Activity: StoryObj<{
  word: string
  minutesRunning: number
  inputTokens: number
  outputTokens: number
  stoppable: boolean
}> = {
  args: {
    word: 'Percolating',
    minutesRunning: 11,
    inputTokens: 48_200,
    outputTokens: 3_400,
    stoppable: true,
  },
  argTypes: {
    word: { control: 'select', options: [...defaultChatStrings.activity.words] },
    minutesRunning: { control: { type: 'range', min: 0, max: 90 } },
  },
  render: ({ word, minutesRunning, inputTokens, outputTokens, stoppable }) => (
    <ActivityLine
      word={word}
      startedAt={new Date(Date.now() - minutesRunning * 60_000).toISOString()}
      inputTokens={inputTokens}
      outputTokens={outputTokens}
      onStop={stoppable ? () => console.info('[stop turn]') : undefined}
    />
  ),
}
