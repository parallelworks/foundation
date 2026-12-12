import { DateTime } from 'luxon'
import {
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Disclosure } from '../../../components/Disclosure'
import { fieldBox } from '../../../components/fieldBox'
import { focusOnMount } from '../../../components/focus'
import { Loader } from '../../../components/Loader'
import { useStrings } from '../../../components/Provider'
import { RelativeTime, useElapsed } from '../../../components/relativeTime'
import { toneSurface } from '../../../components/tone'
import { useNearViewport } from '../../../components/useNearViewport'
import { cx } from '../../../cx'
import { formatDuration } from '../../../format'
import { CheckIcon } from '../../../icons'
import { LogViewer } from '../../../logviewer/index'
import {
  computeEditDiff,
  computeWriteRows,
  type DiffRow,
  editSummary,
  isEditDiffTool,
  parseEditArgs,
} from '../../agent/diff'
import { type DiffToken, tokenizeDiffLines } from '../../agent/diffHighlight'
import { languageForPath } from '../../agent/fileLanguage'
import {
  agentColorHex,
  fullToolArgs,
  hiddenCount,
  isGroupableTool,
  isUnattendedToolUse,
  isUserInterruptedTool,
  parseRejection,
  resultNotRun,
  rollupClauses,
  runClauses,
  runningCallLabel,
  shownResult,
  summarizeToolArgs,
  toolHeaderFor,
  toolSummary,
} from '../../agent/toolfmt'
import { thinkingHeading } from '../../agent/transcript'
import { useChatAttachments } from '../../core/ChatProvider'
import { type PartRendererProps, useChatConfig } from '../../core/config'
import { UNFINISHED_CALL_RESULT } from '../../core/parts'
import { replyOf } from '../../core/replySlices'
import { ExpandAllContext, useRemembered } from '../../core/rowMemory'
import type { ChatStrings } from '../../strings'
import type {
  ApprovalPart,
  AttachmentRef,
  ChatMessage as Message,
  MessagePart,
  NoticePart,
  ReasoningPart,
  SubagentPart,
  TextPart,
  TodoSnapshotPart,
  ToolCallPart,
  ToolDecision,
  ToolPresentation,
} from '../../types'
import Markdown from '../../ui/Markdown'
import { chatProseClasses } from '../../ui/prose'
import MessageAttachments from '../MessageAttachments'
import { Reasoning, ReasoningBody } from '../Reasoning'
import { AskAnswered, AskApproval } from './AskApproval'
import { SendingMark, useAnswerSending } from './answerSending'
import { MarkedText, ShownText } from './ShownText'

const COLLAPSED_RESULT_LINES = 12

/** Opens, or closes, every block of the transcripts under it at once; each
 *  still opens and closes on its own afterwards, and a block that appears
 *  later starts the same way. */
export const ExpandAllProvider = ExpandAllContext.Provider

/** A block's open state: as the reader left it when its row was drawn before,
 *  otherwise as expand-all has it, and following expand-all as it changes. */
function useExpandable(
  owner?: object | string | readonly (object | string)[],
  slot = 'open',
): [boolean, (open: boolean) => void] {
  const all = useContext(ExpandAllContext)
  const [open, setOpen] = useRemembered(owner, slot, all ?? false)
  const seen = useRef(all)
  useEffect(() => {
    if (all !== undefined && all !== seen.current) {
      setOpen(all)
    }
    seen.current = all
  }, [all, setOpen])
  return [open, setOpen]
}

// Splits one line's syntax tokens (or the plain text) at the emphasis
// boundaries so changed words get the brighter band without breaking colors.
function LineSpans({
  text,
  tokens,
  emphasis,
}: {
  text: string
  tokens?: DiffToken[] | undefined
  emphasis?: Array<[number, number]> | undefined
}) {
  const pieces = tokens ?? [{ content: text }]
  if (!emphasis || emphasis.length === 0) {
    return (
      <>
        {pieces.map((t, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: tokens are positional
          <span key={i} style={t.color ? { color: t.color } : undefined}>
            {t.content}
          </span>
        ))}
      </>
    )
  }
  const inEmphasis = (pos: number) => emphasis.some(([a, b]) => pos >= a && pos < b)
  const out: React.ReactNode[] = []
  let offset = 0
  let key = 0
  for (const t of pieces) {
    let start = 0
    while (start < t.content.length) {
      const abs = offset + start
      const emphasized = inEmphasis(abs)
      let end = start + 1
      while (end < t.content.length && inEmphasis(offset + end) === emphasized) {
        end++
      }
      out.push(
        <span
          key={key++}
          className={emphasized ? 'bg-(--theme-success)/30 rounded-[2px]' : undefined}
          style={t.color ? { color: t.color } : undefined}
        >
          {t.content.slice(start, end)}
        </span>,
      )
      start = end
    }
    offset += t.content.length
  }
  return <>{out}</>
}

function DiffRows({
  rows,
  lang,
  dimmed = false,
}: {
  rows: DiffRow[]
  lang: string | null
  /** Drawn without color, for a change that was never written. */
  dimmed?: boolean
}) {
  const [tokens, setTokens] = useState<DiffToken[][] | null>(null)
  const lineKey = useMemo(
    () => rows.map((r) => (r.kind === 'gap' ? '' : r.text)).join('\n'),
    [rows],
  )
  // A long turn edits hundreds of files, and coloring every diff as the transcript is drawn holds
  // the page up for ones that are never scrolled to.
  const box = useRef<HTMLDivElement>(null)
  const near = useNearViewport(box)
  const highlight = dimmed || !near ? null : lang
  useEffect(() => {
    if (!highlight) {
      setTokens(null)
      return
    }
    let live = true
    tokenizeDiffLines(lineKey.split('\n'), highlight).then((t) => {
      if (live) {
        setTokens(t)
      }
    })
    return () => {
      live = false
    }
  }, [highlight, lineKey])
  const numbered = rows.some((r) => r.oldNo !== undefined || r.newNo !== undefined)
  return (
    <div
      ref={box}
      className={cx(
        'overflow-x-auto rounded-md border theme-border font-mono text-xs leading-5',
        dimmed && 'theme-muted-text',
      )}
      data-dimmed={dimmed || undefined}
    >
      {rows.map((row, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
          key={i}
          className={cx(
            'flex whitespace-pre',
            !dimmed && row.kind === 'add' && 'bg-(--theme-success)/15',
            !dimmed && row.kind === 'del' && 'bg-(--theme-error)/15',
            row.kind === 'gap' && 'theme-muted-text',
          )}
        >
          {numbered && (
            <span className="w-10 shrink-0 select-none text-right pr-2 theme-muted-text">
              {row.kind === 'gap' ? '⋯' : (row.newNo ?? row.oldNo ?? '')}
            </span>
          )}
          <span className="w-4 shrink-0 select-none text-center">
            {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}
          </span>
          <span className="pr-3">
            {row.kind === 'gap' ? (
              ''
            ) : (
              <LineSpans
                text={row.text}
                tokens={tokens?.[i]}
                emphasis={!dimmed && row.kind === 'add' ? row.emphasis : undefined}
              />
            )}
          </span>
        </div>
      ))}
    </div>
  )
}

function EditDiffBlock({ part, showDiff = true }: { part: ToolCallPart; showDiff?: boolean }) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  // A streaming transcript re-renders this block on every token; the diff is
  // the costly part, so it runs once per edit.
  const diff = useMemo(() => {
    const a = parseEditArgs(part.args)
    if (!a) {
      return null
    }
    if (part.name === 'EditFile') {
      const model = computeEditDiff(a.old_string ?? '', a.new_string ?? '', part.startLine)
      // The model's counts are the whole edit's, so the outcome needs no second diff.
      return { a, model, outcome: strings.tools.edited(model.added, model.removed) }
    }
    return {
      a,
      model: computeWriteRows(a.content ?? ''),
      outcome: editSummary(part.name, part.args, strings.tools),
    }
  }, [part.name, part.args, part.startLine, strings.tools])
  if (!diff) {
    return null
  }
  const { a, model } = diff
  const result = part.result ?? ''
  const done = part.status === 'ok' || part.status === 'error'
  const notRun = done && resultNotRun(result)
  // The outcome waits for the result, and a failure, or a change that was never written, reads in its place.
  const outcome = !done
    ? ''
    : notRun || part.status === 'error'
      ? toolSummary(part.name, part.args, result, part.status === 'error', {
          strings: strings.tools,
        })
      : diff.outcome
  return (
    <div className="mt-1.5 space-y-1">
      {outcome && (
        <div
          className={cx(
            'text-xs',
            part.status === 'error' ? 'text-(--theme-error-text)' : 'theme-muted-text',
          )}
          data-testid="edit-outcome"
        >
          {outcome}
        </div>
      )}
      {showDiff && <DiffRows rows={model.rows} lang={languageForPath(a.path)} dimmed={notRun} />}
      {showDiff && model.truncated && (
        <div className="text-xs theme-muted-text">{t.diffTruncated}</div>
      )}
    </div>
  )
}

function ResultBody({ part }: { part: ToolCallPart }) {
  const { strings } = useChatConfig()
  const { common } = useStrings()
  const t = strings.agentTranscript
  const [showAll, setShowAll] = useRemembered(part.id, 'all', false)
  const raw = part.result ?? ''
  const result = shownResult(part.name, part.args, raw, strings.tools)
  if (result.trim() === '') {
    return <div className="text-xs theme-muted-text">{t.noOutput}</div>
  }
  // The exit code line stays: it is how a command that printed something says it failed.
  if (part.name === 'Bash' && result === raw) {
    return (
      <div className="rounded-md overflow-hidden border theme-border">
        <LogViewer
          log={result.replace(/\n+$/, '')}
          width="100%"
          height="unset"
          inline
          lineNumbers={false}
          hideExpand
        />
      </div>
    )
  }
  const lines = result.replace(/\n+$/, '').split('\n')
  const shown = showAll ? lines : lines.slice(0, COLLAPSED_RESULT_LINES)
  const hidden = lines.length - shown.length
  return (
    <div className="space-y-1">
      <pre className="overflow-x-auto rounded-md border theme-border p-2 font-mono text-xs leading-5 whitespace-pre">
        {shown.join('\n')}
      </pre>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="text-xs text-(--theme-link) hover:underline"
        >
          {t.moreLines(hidden)}
        </button>
      )}
      {showAll && lines.length > COLLAPSED_RESULT_LINES && (
        <button
          type="button"
          onClick={() => setShowAll(false)}
          className="text-xs text-(--theme-link) hover:underline"
        >
          {common.showLess}
        </button>
      )}
    </div>
  )
}

/** A status mark, which color alone tells apart, with its status in words for
 *  a screen reader. */
function StatusMark({ status, children }: { status: string; children: ReactNode }) {
  return (
    <>
      <span aria-hidden="true" className="contents">
        {children}
      </span>
      <span className="sr-only">{status}</span>
    </>
  )
}

function ToolStatusDot({ part }: { part: ToolCallPart }) {
  const t = useChatConfig().strings.agentTranscript
  if (part.status === 'running') {
    return (
      <StatusMark status={t.running}>
        <Loader inline decorative size={14} color="var(--theme-muted-text-color)" />
      </StatusMark>
    )
  }
  if (part.status === 'waiting') {
    return (
      <StatusMark status={t.approvalLabel}>
        <span className="leading-none text-(--theme-accent)">●</span>
      </StatusMark>
    )
  }
  // A call a person declined or stopped, that nobody could approve, or whose turn ended under it
  // didn't fail, and didn't succeed either, whichever status it ended with.
  const result = part.result ?? ''
  if (isUserInterruptedTool(result) || result === UNFINISHED_CALL_RESULT) {
    return <NeutralDot status={t.interrupted} />
  }
  if (parseRejection(result) || isUnattendedToolUse(result)) {
    return <NeutralDot status={t.approvalDenied} />
  }
  if (part.status === 'error') {
    return (
      <StatusMark status={t.failed}>
        <span className="leading-none text-(--theme-error)">●</span>
      </StatusMark>
    )
  }
  return (
    <StatusMark status={t.done}>
      <span className="leading-none text-(--theme-success)">●</span>
    </StatusMark>
  )
}

function NeutralDot({ status }: { status: string }) {
  return (
    <StatusMark status={status}>
      <span className="leading-none theme-muted-text">●</span>
    </StatusMark>
  )
}

/** A failed call's output under its row, as much as a folded block shows. */
function FailedOutput({ part }: { part: ToolCallPart }) {
  const { strings } = useChatConfig()
  const text = shownResult(part.name, part.args, part.result ?? '', strings.tools).replace(
    /\n+$/,
    '',
  )
  if (text.trim() === '') {
    return (
      <div className="ml-5 mt-0.5 text-[13px] text-(--theme-error-text)">
        {strings.agentTranscript.failedWith(strings.agentTranscript.noOutput)}
      </div>
    )
  }
  // Color can't be the only sign of a failure, so the first line says it in words; a verdict already does.
  const [first = '', ...rest] = text.split('\n')
  const hidden = rest.length + 1 - COLLAPSED_RESULT_LINES
  return (
    <div className="ml-5 mt-0.5 min-w-0 text-(--theme-error-text)" data-testid="failed-output">
      <div className="text-[13px] break-words">
        {endedUnrun(part.result ?? '') ? first : strings.agentTranscript.failedWith(first)}
      </div>
      {rest.length > 0 && (
        <pre className="overflow-x-auto font-mono text-xs leading-5 whitespace-pre-wrap break-words">
          {rest.slice(0, COLLAPSED_RESULT_LINES - 1).join('\n')}
        </pre>
      )}
      {hidden > 0 && (
        <div className="text-xs theme-muted-text">{strings.agentTranscript.moreLines(hidden)}</div>
      )}
    </div>
  )
}

/** A part's toggle row: its status mark and name, across the transcript's width. */
const rowSummaryClasses = 'min-h-6 w-full'

function RowSummary({ text }: { text: string | undefined }) {
  return text ? (
    <div className="ml-5 mt-0.5 truncate text-[13px] theme-muted-text">{text}</div>
  ) : null
}

/** A call's row: its status and signature, or the host's words for it, opening
 *  to its full arguments and result. `children` is a host's drawing of the
 *  call, shown under the row in place of the one-line summary, or inside it
 *  when the host names the call. */
function ToolCallBlock({
  part,
  message,
  children,
}: {
  part: ToolCallPart
  message: PartRendererProps['message']
  children?: ReactNode
}) {
  const { slots } = useChatConfig()
  const presentation = slots.toolPresentation?.(part, message)
  const Footer = slots.toolFooters?.[part.name]
  return (
    <div className="py-1.5 text-sm" data-testid="tool-call-part">
      <ToolCallBody part={part} presentation={presentation}>
        {children}
      </ToolCallBody>
      {Footer && (
        <div className="ml-5 min-w-0">
          <Footer part={part} message={message} />
        </div>
      )}
    </div>
  )
}

/** All of a call but a host's footer. Memoized on the call, which keeps its
 *  identity until a delta changes it: a reply streaming after it re-renders its
 *  message for every token, and a long turn holds hundreds of calls. One a host
 *  words or draws is handed new words or a new drawing each time, and draws
 *  again. */
const ToolCallBody = memo(function ToolCallBody({
  part,
  presentation,
  children,
}: {
  part: ToolCallPart
  presentation: ToolPresentation | undefined
  children?: ReactNode
}) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  const [expanded, setExpanded] = useExpandable(part.id)
  // A named call keeps its drawing behind the row unless the host keeps it
  // open; a call waiting on an answer always shows what it asks.
  const drawingInPanel =
    !!children && !!presentation && !presentation.open && part.status !== 'waiting'
  const header = toolHeaderFor(part.name)
  const argSummary = summarizeToolArgs(header.arg, part.args, header.argOnly)
  const isDiff = isEditDiffTool(part.name)
  // An edit's summary diffs its strings, so it is worked out once per change to
  // the part rather than on every render of a streaming transcript.
  const summary = useMemo(
    () =>
      part.status === 'running'
        ? t.running
        : toolSummary(part.name, part.args, part.result ?? '', part.status === 'error', {
            editSummary,
            strings: strings.tools,
          }),
    [part.status, part.name, part.args, part.result, t.running, strings.tools],
  )
  return (
    <>
      <Disclosure
        open={expanded}
        onOpenChange={setExpanded}
        // An edit shows its whole diff, so only one whose diff is folded has anything to open.
        disabled={isDiff && !part.foldDiff}
        summaryClassName={rowSummaryClasses}
        summary={
          <>
            <ToolStatusDot part={part} />
            {presentation ? (
              <span className="text-[13px] leading-5 min-w-0 truncate theme-text">
                {presentation.label}
              </span>
            ) : (
              <span className="font-mono text-[13px] leading-5 min-w-0 truncate">
                <span className="font-semibold">
                  <MarkedText text={header.label} />
                </span>
                {argSummary && (
                  <span className="theme-muted-text">
                    (<MarkedText text={argSummary} />)
                  </span>
                )}
                {part.argsRewritten && <span className="theme-muted-text"> {t.argsRewritten}</span>}
              </span>
            )}
          </>
        }
        panelClassName="ml-5 mt-1 space-y-1.5"
      >
        {!isDiff && fullToolArgs(header.arg, part.args) && (
          <pre className="overflow-x-auto rounded-md bg-(--theme-muted-panel-bg) p-2 font-mono text-xs whitespace-pre-wrap">
            {presentation && (
              <span className="font-semibold">
                <MarkedText text={header.label} />{' '}
              </span>
            )}
            <MarkedText text={fullToolArgs(header.arg, part.args)} />
          </pre>
        )}
        {isDiff ? null : drawingInPanel ? (
          <div className="min-w-0">{children}</div>
        ) : (
          <ResultBody part={part} />
        )}
      </Disclosure>
      {part.status === 'error' && !expanded && !isDiff && <FailedOutput part={part} />}
      {children && !drawingInPanel && <div className="mt-1.5 min-w-0 sm:ml-5">{children}</div>}
      {!isDiff &&
        !expanded &&
        part.status !== 'waiting' &&
        part.status !== 'error' &&
        (!children || drawingInPanel) && (
          // A drawn call's raw result is not a line to read; its host's summary is.
          <RowSummary
            text={
              part.status === 'running'
                ? summary
                : (presentation?.summary ?? (drawingInPanel ? undefined : summary))
            }
          />
        )}
      {isDiff && (
        <div className="ml-5">
          <EditDiffBlock part={part} showDiff={!part.foldDiff || expanded} />
        </div>
      )}
      {part.decision && <DecisionLine decision={part.decision} />}
    </>
  )
})

function decisionLabel(d: ToolDecision, t: ChatStrings['agentTranscript']): string {
  switch (d.status) {
    case 'approved':
      if (d.by === 'auto-reviewer') {
        return t.allowedByReviewer
      }
      if (d.edited) {
        return d.name ? t.allowedWithChangesBy(d.name) : t.allowedWithChanges
      }
      return d.name ? t.allowedBy(d.name) : t.allowed
    case 'denied':
      if (d.by === 'auto-reviewer') {
        return t.deniedByReviewer
      }
      return d.name ? t.deniedBy(d.name) : t.denied
    case 'expired':
      return t.approvalExpired
    case 'timed_out':
      return d.by === 'auto-reviewer' ? t.reviewTimedOut : t.approvalTimedOut
    case 'failed':
      return d.by === 'auto-reviewer' ? t.reviewFailed : t.denied
  }
}

function DecisionLine({ decision }: { decision: ToolDecision }) {
  const { strings } = useChatConfig()
  const approved = decision.status === 'approved'
  // The reviewer's plain yes hangs off its call, as the terminal draws it, rather than reading as a verdict.
  const hung = reviewerApproval(decision)
  // An approval needs no reason to read; a reviewer's no, or its failure to answer, does.
  const showReason = !!decision.reason && decision.by === 'auto-reviewer' && !approved
  return (
    <div className="ml-5 mt-0.5 text-xs theme-muted-text" data-testid="tool-decision">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1">
        <span
          aria-hidden="true"
          className={cx('leading-none', approved && !hung && 'text-(--theme-success)')}
        >
          {hung ? '⎿' : approved ? '✓' : '✗'}
        </span>
        <span>{decisionLabel(decision, strings.agentTranscript)}</span>
        {decision.note && (
          <span className="min-w-0 max-w-full truncate">
            (<ShownText text={decision.note} strict />)
          </span>
        )}
        {decision.at && (
          <>
            <span aria-hidden="true">·</span>
            <RelativeTime value={decision.at} className="shrink-0" />
          </>
        )}
      </div>
      {decision.action && (
        <div className="flex min-w-0 gap-1.5 pl-3">
          {/* biome-ignore lint/style/noJsxLiterals: a gutter glyph, not words */}
          <span aria-hidden="true">⎿</span>
          <span
            dir="ltr"
            className={cx('min-w-0 truncate font-mono', runOrder)}
            data-testid="decision-action"
          >
            <ShownText text={decision.action} strict runOrder />
          </span>
        </div>
      )}
      {showReason && decision.reason && (
        <p className="mt-0.5 whitespace-pre-wrap pl-5">
          <ShownText text={decision.reason} multiline strict />
        </p>
      )}
    </div>
  )
}

/** Drawn the way the TUI draws a delegated Task: a tool-shaped header
 *  `Task(description)`, and under it the latest action while running or
 *  `Done (summary)` once finished. Expanding shows the whole activity feed. */
function SubagentCard({ part }: { part: SubagentPart }) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  const [expanded, setExpanded] = useExpandable(part.id)
  const color = agentColorHex(part.color)
  const label = part.agentType && part.agentType !== 'default' ? part.agentType : t.subagent
  const actions = part.actions ?? []
  const latest = actions[actions.length - 1]
  const canExpand = actions.length > 0 || !!part.report
  const reviewing = part.status === 'running' && (part.reviewing ?? 0) > 0
  const detail = part.interrupted ? t.interruptedReason : part.summary
  const outcome =
    part.status === 'running'
      ? reviewing
        ? t.reviewing(part.reviewing ?? 0)
        : latest || t.running
      : `${part.status === 'done' ? t.done : t.failed}${detail ? ` (${detail})` : ''}`
  return (
    <div className="py-1.5 text-sm" data-testid="subagent-part">
      <Disclosure
        open={expanded}
        onOpenChange={setExpanded}
        disabled={!canExpand}
        summaryClassName={rowSummaryClasses}
        summary={
          <>
            <StatusMark
              status={
                part.status === 'running' ? t.running : part.status === 'failed' ? t.failed : t.done
              }
            >
              {part.status === 'running' ? (
                <span className="mt-[3px]">
                  <Loader inline decorative size={14} color="var(--theme-muted-text-color)" />
                </span>
              ) : (
                <span
                  className={cx(
                    'leading-none',
                    part.status === 'failed' ? 'text-(--theme-error)' : 'text-(--theme-success)',
                  )}
                  style={color && part.status !== 'failed' ? { color } : undefined}
                >
                  ●
                </span>
              )}
            </StatusMark>
            <span className="font-mono text-[13px] leading-5 min-w-0 truncate">
              <span className="font-semibold">{label}</span>
              {part.description && <span className="theme-muted-text">({part.description})</span>}
            </span>
          </>
        }
        panelClassName={cx(
          'ml-5 mt-0.5 space-y-1 text-[13px]',
          part.status === 'failed' ? 'text-(--theme-error-text)' : 'theme-muted-text',
        )}
      >
        {(actions.length > 0 || part.status !== 'running' || reviewing) && (
          <ul className="space-y-0.5">
            {actions.map((a, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: feed is append-only
              <li key={i}>{a}</li>
            ))}
            {(part.status !== 'running' || reviewing) && (
              <li data-testid="subagent-outcome">{outcome}</li>
            )}
          </ul>
        )}
        {part.report && (
          <div className="border-l-2 theme-border pl-3 text-sm theme-muted-text">
            <Markdown compact>{part.report}</Markdown>
          </div>
        )}
      </Disclosure>
      {!expanded && (
        <div
          className={cx(
            'ml-5 mt-0.5 text-[13px]',
            part.status === 'failed' ? 'text-(--theme-error-text)' : 'theme-muted-text',
          )}
        >
          {outcome}
        </div>
      )}
    </div>
  )
}

/** Whether the ISO time has passed, turning true when it does. */
function useExpired(expiresAt: string | undefined): boolean {
  const [expired, setExpired] = useState(
    () => !!expiresAt && DateTime.fromISO(expiresAt) <= DateTime.now(),
  )
  useEffect(() => {
    if (!expiresAt || expired) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      const left = DateTime.fromISO(expiresAt).diffNow().toMillis()
      if (left <= 0) {
        setExpired(true)
        return
      }
      // A timer past about 24 days fires at once, so check back daily.
      timer = setTimeout(arm, Math.min(left, 86_400_000))
    }
    arm()
    return () => clearTimeout(timer)
  }, [expiresAt, expired])
  return expired
}

// Text that runs is drawn in the order it runs: a right-to-left letter alone can otherwise move the
// arguments around it, with no hidden character to mark.
const runOrder = '[unicode-bidi:bidi-override]'

// An answer's button. One that is off waits on an entry, or on an answer being sent.
const answerButton =
  'inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full disabled:opacity-50'
const outlinedAnswer = 'border theme-border hover:not-disabled:theme-hover'

function ConfirmApproval({
  part,
  onAnswer,
}: {
  part: ApprovalPart
  onAnswer?: PartRendererProps['onApprovalAnswer']
}) {
  const { strings } = useChatConfig()
  const { common } = useStrings()
  const t = strings.agentTranscript
  const [feedback, setFeedback] = useState<string | null>(null)
  const expired = useExpired(part.expiresAt)
  const { sending, answer } = useAnswerSending<'allow' | 'allowDir' | 'deny' | 'feedback'>(
    part.id,
    onAnswer,
  )
  const busy = sending !== null
  const [allowLabel, denyLabel] = {
    command: [t.allowOnce, t.deny],
    code: [t.allowCode, t.denyCode],
    path: [t.allowPath, t.denyPath],
    call: [t.allowCall, t.denyCall],
  }[part.subject ?? 'command']
  const warningId = useId()
  const directoryShown =
    !expired && !!onAnswer && feedback === null && part.canAllowDirectory !== false
  // Counts only the marks on screen, the heading's too, so the warning never points at one that isn't
  // there or leaves one out.
  const hidden =
    hiddenCount(part.header ?? part.toolName ?? '', { strict: true }) +
    hiddenCount(part.command ?? '', { multiline: true, strict: true }) +
    hiddenCount(part.reason ?? '', { multiline: true, strict: true }) +
    (directoryShown ? hiddenCount(part.allowDirectoryLabel ?? '', { strict: true }) : 0)
  const describedBy = hidden > 0 ? warningId : undefined
  return (
    <>
      {hidden > 0 && (
        <p id={warningId} className="text-xs text-(--theme-warning-text)">
          {t.hiddenCharacters(hidden)}
        </p>
      )}
      {part.command && (
        <pre
          dir="ltr"
          className={cx(
            'overflow-x-auto rounded-md bg-(--theme-muted-panel-bg) p-2 font-mono text-xs whitespace-pre-wrap',
            runOrder,
          )}
        >
          <ShownText text={part.command} multiline strict runOrder />
        </pre>
      )}
      {part.reason && (
        <div className="text-xs theme-muted-text">
          <ShownText text={part.reason} multiline strict />
        </div>
      )}
      {expired ? (
        <div className="text-xs theme-muted-text">{t.approvalRequestExpired}</div>
      ) : !onAnswer ? (
        <div className="text-xs theme-muted-text">
          {part.waitingOn ? t.approvalWaitingOn(part.waitingOn) : t.approvalPending}
        </div>
      ) : feedback === null ? (
        <div className="flex flex-wrap gap-2" aria-busy={busy || undefined}>
          <button
            type="button"
            disabled={busy}
            onClick={() => answer('allow', { kind: 'confirm', allowed: true })}
            aria-describedby={describedBy}
            className={cx(answerButton, 'bg-(--theme-accent) text-(--theme-accent-text)')}
          >
            {sending === 'allow' && <SendingMark />}
            {allowLabel}
          </button>
          {part.canAllowDirectory !== false && (
            <button
              type="button"
              disabled={busy}
              onClick={() => answer('allowDir', { kind: 'confirm', allowed: true, allowDir: true })}
              aria-describedby={describedBy}
              className={cx(answerButton, outlinedAnswer)}
            >
              {sending === 'allowDir' && <SendingMark />}
              {/* One flex item, so the button's gap doesn't open spaces around a mark. */}
              <span>
                {part.allowDirectoryLabel ? (
                  <ShownText text={part.allowDirectoryLabel} strict />
                ) : (
                  t.allowDirectory
                )}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => answer('deny', { kind: 'confirm', allowed: false })}
            aria-describedby={describedBy}
            className={cx(answerButton, outlinedAnswer, 'text-(--theme-error-text)')}
          >
            {sending === 'deny' && <SendingMark />}
            {denyLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setFeedback('')}
            aria-describedby={describedBy}
            className={cx(answerButton, outlinedAnswer)}
          >
            {t.denyWithFeedback}
          </button>
        </div>
      ) : (
        <form
          className="flex gap-2"
          aria-busy={busy || undefined}
          onSubmit={(e) => {
            e.preventDefault()
            if (feedback.trim()) {
              answer('feedback', {
                kind: 'confirm',
                allowed: false,
                denyMessage: feedback.trim(),
              })
            }
          }}
        >
          <input
            ref={focusOnMount}
            value={feedback}
            readOnly={busy}
            onChange={(e) => setFeedback(e.target.value)}
            aria-label={t.feedbackLabel}
            aria-describedby={describedBy}
            placeholder={t.feedbackPlaceholder}
            className={cx(fieldBox({ size: 'sm' }), 'flex-1')}
          />
          <button
            type="submit"
            aria-describedby={describedBy}
            disabled={busy || !feedback.trim()}
            className={cx(answerButton, 'bg-(--theme-accent) text-(--theme-accent-text)')}
          >
            {sending === 'feedback' && <SendingMark />}
            {common.send}
          </button>
        </form>
      )}
    </>
  )
}

export function ApprovalBlock({
  part,
  onApprovalAnswer,
}: {
  part: ApprovalPart
  onApprovalAnswer?: PartRendererProps['onApprovalAnswer']
}) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  const headingId = useId()
  // A lone question is named by its header; several are named by their tabs.
  const lone = part.questions?.length === 1 ? part.questions[0] : undefined
  const heading = part.header ?? (part.approvalKind === 'ask' ? lone?.header : part.toolName)
  if (part.resolved && part.approvalKind === 'plan' && part.plan) {
    // An answered plan is still the plan the work follows, so it stays in view.
    return (
      <div className="my-1.5 space-y-1.5" data-testid="approval-part">
        <div className={chatProseClasses}>
          <Markdown isStreaming={false}>{part.plan}</Markdown>
        </div>
        <div className="flex items-center gap-2 text-xs theme-muted-text">
          <CheckIcon className="w-3.5 h-3.5" />
          <span>
            {t.answered}
            {part.answer && (
              <>
                {': '}
                <ShownText text={part.answer} strict />
              </>
            )}
          </span>
        </div>
      </div>
    )
  }
  if (part.resolved) {
    return (
      <div
        className={cx(
          'my-1.5 rounded-lg border theme-border text-xs theme-muted-text',
          part.approvalKind === 'ask' ? 'p-3 space-y-4' : 'p-2.5 space-y-1',
        )}
        data-testid="approval-part"
      >
        {part.approvalKind === 'ask' ? (
          <AskAnswered part={part} />
        ) : (
          <div className="flex items-center gap-2">
            <CheckIcon className="w-3.5 h-3.5" />
            <span>
              {t.answered}
              {part.answer && (
                <>
                  {': '}
                  <ShownText text={part.answer} strict />
                </>
              )}
            </span>
          </div>
        )}
      </div>
    )
  }
  return (
    // A question the turn waits on: one named group, so a screen reader hears
    // what is being asked before the answers.
    <fieldset
      aria-labelledby={heading ? headingId : undefined}
      aria-label={heading ? undefined : t.approvalLabel}
      className="my-1.5 min-w-0 rounded-lg border border-(--theme-accent) p-3 space-y-2"
      data-testid="approval-part"
    >
      {heading && (
        <div id={headingId} className="text-xs font-semibold">
          <ShownText text={heading} strict />
        </div>
      )}
      {part.approvalKind === 'confirm' ? (
        <ConfirmApproval part={part} onAnswer={onApprovalAnswer} />
      ) : part.approvalKind === 'plan' ? (
        <PlanApproval part={part} />
      ) : (
        <AskApproval part={part} onAnswer={onApprovalAnswer} />
      )}
    </fieldset>
  )
}

// A plan awaiting approval is read-only here; answering stays with the session's terminal.
function PlanApproval({ part }: { part: ApprovalPart }) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  return (
    <>
      <div className="text-xs theme-muted-text">{t.planPending}</div>
      {part.plan && (
        <div className="prose prose-sm max-w-none rounded-md bg-(--theme-muted-panel-bg) p-2 text-(--theme-app)">
          <Markdown isStreaming={false}>{part.plan}</Markdown>
        </div>
      )}
    </>
  )
}

function TodoSnapshotBlock({ part }: { part: TodoSnapshotPart }) {
  const { strings } = useChatConfig()
  const t = strings.agentTranscript
  return (
    <div className="my-1.5 rounded-lg border theme-border p-2.5" data-testid="todo-part">
      <div className="text-xs font-semibold theme-muted-text mb-1">{t.tasks}</div>
      <ul className="space-y-0.5 text-sm">
        {part.todos.map((todo) => (
          <li
            key={todo.content}
            className={cx(
              'flex items-start gap-2',
              todo.status === 'completed' && 'line-through theme-muted-text',
              todo.status === 'in_progress' && 'font-semibold',
            )}
          >
            <span aria-hidden="true" className="select-none font-mono">
              {todo.status === 'completed' ? '✔' : todo.status === 'in_progress' ? '■' : '□'}
            </span>
            <span className="sr-only">
              {todo.status === 'completed'
                ? t.todoCompleted
                : todo.status === 'in_progress'
                  ? t.todoInProgress
                  : t.todoPending}
            </span>
            <span>
              <ShownText
                text={
                  todo.status === 'in_progress' && todo.activeForm ? todo.activeForm : todo.content
                }
              />
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function NoticeBlock({ part }: { part: NoticePart }) {
  const [open, setOpen] = useExpandable(part)
  if (part.kind === 'notice') {
    if (part.detail && part.open) {
      return (
        <div className="my-1.5" data-testid="notice-part">
          <div className="whitespace-pre-wrap text-[13px] theme-muted-text">
            <ShownText text={part.text} multiline marked />
          </div>
          <div className="ml-4 mt-1 text-sm theme-muted-text wrap-break-word">
            <Markdown compact>{part.detail}</Markdown>
          </div>
        </div>
      )
    }
    if (!part.detail) {
      return (
        <div
          className="my-1.5 whitespace-pre-wrap text-[13px] theme-muted-text"
          data-testid="notice-part"
        >
          <ShownText text={part.text} multiline marked />
        </div>
      )
    }
    return (
      <div className="my-1.5" data-testid="notice-part">
        <Disclosure
          open={open}
          onOpenChange={setOpen}
          summary={
            <span className="min-w-0 flex-1 whitespace-pre-wrap">
              <ShownText text={part.text} multiline marked />
            </span>
          }
          summaryClassName="w-full text-[13px] theme-muted-text hover:theme-text"
          panelClassName="ml-4 mt-1 border-l-2 theme-border pl-3 text-sm theme-muted-text wrap-break-word"
        >
          <Markdown compact>{part.detail}</Markdown>
        </Disclosure>
      </div>
    )
  }
  return (
    <div
      className={cx(
        'my-1 text-xs rounded-md border px-2.5 py-1.5',
        toneSurface[part.kind === 'error' ? 'error' : 'warning'],
      )}
      data-testid={`${part.kind}-part`}
    >
      <ShownText text={part.text} multiline marked />
    </div>
  )
}

/** The TUI's thought: while it streams only its latest lines show, as the
 *  activity line already says the agent is working; then it folds to a label
 *  and opens in place on request. A thought with no text draws nothing. */
const ReasoningBlock = memo(function ReasoningBlock({
  part,
  isStreaming,
  whole = false,
}: {
  part: ReasoningPart
  isStreaming?: boolean
  /** Shows all of a thought while it streams, not only its latest lines. */
  whole?: boolean
}) {
  const { strings } = useChatConfig()
  const t = strings.thinking
  const [expanded, setExpanded] = useExpandable(part)
  if (part.text.trim() === '') {
    return null
  }
  const markdown = <Markdown isStreaming={isStreaming ?? false}>{part.text}</Markdown>
  if (isStreaming) {
    return (
      <div className="py-1.5" data-testid="reasoning-part">
        <ReasoningBody className={cx(!whole && 'chat-reasoning-tail')}>
          <div
            className={cx(!whole && 'flex max-h-20 flex-col justify-end overflow-hidden')}
            data-testid="reasoning-body"
          >
            {markdown}
          </div>
        </ReasoningBody>
      </div>
    )
  }
  const heading = thinkingHeading(part.text)
  const label = heading ? (
    <MarkedText text={heading} />
  ) : part.durationMs ? (
    t.thoughtFor(formatDuration(part.durationMs))
  ) : (
    t.thoughtProcess
  )
  return (
    <div className="py-1.5" data-testid="reasoning-part">
      <Reasoning label={label} open={expanded} onOpenChange={setExpanded}>
        <div data-testid="reasoning-body">{markdown}</div>
      </Reasoning>
    </div>
  )
})

function TextBlock({ part, isStreaming }: { part: TextPart; isStreaming?: boolean }) {
  return (
    <div className={cx(chatProseClasses, '[&:not(:first-child)]:mt-4')}>
      <Markdown isStreaming={isStreaming ?? false}>{part.text}</Markdown>
    </div>
  )
}

function PartDispatch(props: PartRendererProps) {
  const { slots } = useChatConfig()
  const part = props.part
  const Tool = part.kind === 'tool_call' ? slots.toolRenderers?.[part.name] : undefined
  if (Tool && part.kind === 'tool_call') {
    const approval = props.message.parts?.find(
      (p): p is ApprovalPart => p.kind === 'approval' && p.id === part.id,
    )
    return (
      <ToolCallBlock part={part} message={props.message}>
        <Tool
          part={part}
          message={props.message}
          {...(approval ? { approval } : {})}
          {...(props.isStreaming !== undefined ? { isStreaming: props.isStreaming } : {})}
          {...(props.onApprovalAnswer ? { onApprovalAnswer: props.onApprovalAnswer } : {})}
        />
      </ToolCallBlock>
    )
  }
  const Override = slots.partRenderers?.[props.part.kind]
  if (Override) {
    return <Override {...props} />
  }
  if (part.kind === 'tool_call') {
    return <ToolCallBlock part={part} message={props.message} />
  }
  return (
    <BuiltinPart
      part={props.part}
      isStreaming={props.isStreaming ?? false}
      onApprovalAnswer={props.onApprovalAnswer}
    />
  )
}

/** The package's own drawing of a part. Memoized on the part itself, which
 *  keeps its identity until a delta changes it, so a streamed token re-renders
 *  only the part it lands in, not every finished call and answer before it. */
const BuiltinPart = memo(function BuiltinPart({
  part,
  isStreaming,
  onApprovalAnswer,
}: {
  part: MessagePart
  isStreaming: boolean
  onApprovalAnswer: PartRendererProps['onApprovalAnswer']
}) {
  switch (part.kind) {
    case 'text':
      return <TextBlock part={part} isStreaming={isStreaming} />
    case 'reasoning':
      return <ReasoningBlock part={part} isStreaming={isStreaming} />
    case 'subagent':
      return <SubagentCard part={part} />
    case 'approval':
      return <ApprovalBlock part={part} onApprovalAnswer={onApprovalAnswer} />
    case 'notice':
    case 'warning':
    case 'error':
      return <NoticeBlock part={part} />
    case 'todo_snapshot':
      return <TodoSnapshotBlock part={part} />
    case 'image':
      return <CallImages images={part.images} />
    default:
      return null
  }
})

/** The pictures a call returned. Each opens at full size through the
 *  adapter, as a message's own attachments do, not as its inline preview. */
function CallImages({ images }: { images: AttachmentRef[] }) {
  const attachments = useChatAttachments()
  const downloadUrl = useMemo(
    () => (attachments ? (id: string) => attachments.downloadUrl(id) : undefined),
    [attachments],
  )
  return (
    <MessageAttachments attachments={images} downloadUrl={downloadUrl} className="mt-1.5 sm:ml-5" />
  )
}

// `from` is the message a part came from when it is not the one drawn: the start of a run that
// ends in the message after it.
type RunMember = { part: ToolCallPart | ReasoningPart; index: number; from?: Message | undefined }

type CallMember = { part: ToolCallPart; index: number; from?: Message | undefined }

type RenderItem =
  | { kind: 'single'; part: MessagePart; index: number }
  // Subagents started in the background one after another, drawn as one launch with their names.
  | { kind: 'launch'; parts: SubagentPart[]; index: number; last: number }
  // Adjacent thoughts drawn as one line, labeled by the first.
  | { kind: 'reasoning'; parts: ReasoningPart[]; index: number; last: number }
  | { kind: 'rollup'; members: RunMember[] }
  // Consecutive calls to one tool that the rollup leaves out, such as failed
  // ones or ones a host draws.
  | { kind: 'calls'; members: CallMember[] }

/** The indexes of the first and last parts an item draws. */
function span(item: RenderItem): [number, number] {
  switch (item.kind) {
    case 'single':
      return [item.index, item.index]
    case 'launch':
    case 'reasoning':
      return [item.index, item.last]
    default:
      return [item.members[0]?.index ?? 0, item.members.at(-1)?.index ?? 0]
  }
}

/** The item with its parts' indexes moved by `by`, its members marked with the message each of
 *  those now before the first came from. */
function moved(item: RenderItem, by: number, from: (index: number) => Message): RenderItem {
  const member = <M extends { index: number }>(m: M): M & { from?: Message } =>
    m.index + by < 0
      ? { ...m, index: m.index + by, from: from(m.index) }
      : { ...m, index: m.index + by }
  switch (item.kind) {
    case 'single':
      return { ...item, index: item.index + by }
    case 'launch':
    case 'reasoning':
      return { ...item, index: item.index + by, last: item.last + by }
    case 'rollup':
      return { ...item, members: item.members.map(member) }
    default:
      return { ...item, members: item.members.map(member) }
  }
}

/** How a message draws its share of a reply that continues across messages:
 *  each group of parts is drawn in the row of the message it ends in, so a run
 *  of calls across a split folds once, where the reader reads on from it. */
export interface PartsSeam {
  /** Parts of the messages before, each with its message, that start a group ending in this one. */
  lead: { part: MessagePart; message: Message }[]
  /** How many of the message's own last parts start a group that the next message's row draws. */
  cut: number
}

/** Each message's share of a reply split across `messages`, which continue one another. */
export function splitReply(
  messages: Message[],
  hostDrawn: (toolName: string) => boolean,
  joinsRollup: (part: ToolCallPart, message: Message) => boolean,
  foldEveryRun: boolean,
): PartsSeam[] {
  const all = messages.flatMap((message) =>
    (message.parts ?? []).map((part) => ({ part, message })),
  )
  const messageOf = new Map<MessagePart, Message>(all.map(({ part, message }) => [part, message]))
  const items = buildRenderItems(
    all.map(({ part }) => part),
    hostDrawn,
    (part) => {
      const message = messageOf.get(part)
      return !!message && joinsRollup(part, message)
    },
    foldEveryRun,
  ).map(span)
  const offsets: number[] = []
  let at = 0
  for (const message of messages) {
    offsets.push(at)
    at += message.parts?.length ?? 0
  }
  // Where each message's row starts drawing: at the start of a group its first part continues.
  const begins = offsets.map((offset, row) => {
    const across =
      row > 0 ? items.find(([first, last]) => first < offset && last >= offset) : undefined
    return across ? across[0] : offset
  })
  return messages.map((message, row) => {
    const offset = offsets[row] ?? 0
    const begin = begins[row] ?? offset
    const next = begins[row + 1] ?? all.length
    const own = message.parts?.length ?? 0
    return {
      lead: all.slice(begin, Math.max(begin, Math.min(offset, next))),
      cut: own - Math.max(0, Math.min(next - offset, own)),
    }
  })
}

/** The owners of a group's open state: its first part, and the first of each message it crosses
 *  into, so it opens as the reader left it once the messages around it arrive. */
function groupOwners(
  members: { part: ToolCallPart | ReasoningPart; from?: Message | undefined }[],
) {
  return members.flatMap((m, i) =>
    i === 0 || m.from !== members[i - 1]?.from
      ? [m.part.kind === 'tool_call' ? m.part.id : m.part]
      : [],
  )
}

// A run is the same while it holds the same calls from the same messages; its key is its first
// call's place, and nothing it draws reads the others'.
function sameMembers(a: RunMember[], b: RunMember[]): boolean {
  return (
    a.length === b.length &&
    a.every((m, i) => {
      const other = b[i]
      return other?.part === m.part && other.from === m.from
    })
  )
}

/** The items, each run keeping the members it was drawn with while it holds the same parts. */
function keepRuns(before: RenderItem[], items: RenderItem[]): RenderItem[] {
  const runs = new Map<number, RunMember[]>()
  for (const item of before) {
    if (item.kind === 'rollup') {
      runs.set(item.members[0]?.index ?? 0, item.members)
    }
  }
  return items.map((item) => {
    if (item.kind !== 'rollup') {
      return item
    }
    const kept = runs.get(item.members[0]?.index ?? 0)
    return kept && sameMembers(kept, item.members) ? { ...item, members: kept } : item
  })
}

function isReasoning(m: RunMember): m is RunMember & { part: ReasoningPart } {
  return m.part.kind === 'reasoning'
}

/** Two thoughts with nothing visible between them read as one, not as a
 *  stack of identical lines. */
function mergeReasoning(parts: ReasoningPart[]): ReasoningPart {
  // A lone thought keeps its identity, so its memoized block holds.
  if (parts.length === 1 && parts[0]) {
    return parts[0]
  }
  const durationMs = parts.reduce((sum, p) => sum + (p.durationMs ?? 0), 0)
  return {
    kind: 'reasoning',
    text: parts.map((p) => p.text).join('\n\n'),
    ...(durationMs > 0 ? { durationMs } : {}),
  }
}

// Folds runs of two or more consecutive, finished, groupable tool calls into
// one rollup row; failed and still-running members never fold, a plain approval
// folds while any other decision stays in view and ends the run, and standalone
// kinds (edits, todos, subagents) break the run. A thought between two calls
// folds into the run with the work it preceded; the thoughts before and after
// a run keep their own line — mirrors the TUI.
//
// With foldEveryRun a run folds from its first call, and failed and running
// calls join it. Calls to one tool are not grouped, so edits keep their diffs.
export function buildRenderItems(
  parts: MessagePart[],
  hostDrawn: (toolName: string) => boolean = () => false,
  // A drawn call the host names a rollup clause for can fold with other tools.
  joinsRollup: (part: ToolCallPart) => boolean = () => false,
  foldEveryRun = false,
): RenderItem[] {
  const items: RenderItem[] = []
  let run: RunMember[] = []
  const emitThoughts = (members: RunMember[]) => {
    if (members.length > 0) {
      items.push({
        kind: 'reasoning',
        parts: members.map((m) => m.part as ReasoningPart),
        index: members[0]?.index ?? 0,
        last: members.at(-1)?.index ?? 0,
      })
    }
  }
  const emitLoose = (members: RunMember[]) => {
    let thoughts: RunMember[] = []
    for (const m of members) {
      if (isReasoning(m)) {
        thoughts.push(m)
        continue
      }
      emitThoughts(thoughts)
      thoughts = []
      items.push({ kind: 'single', part: m.part, index: m.index })
    }
    emitThoughts(thoughts)
  }
  const flush = () => {
    // Leading and trailing reasoning sits outside the rollup; a run that is
    // all reasoning has an empty core.
    const firstCore = run.findIndex((m) => !isReasoning(m))
    const start = firstCore === -1 ? run.length : firstCore
    const end = firstCore === -1 ? run.length : run.findLastIndex((m) => !isReasoning(m)) + 1
    emitThoughts(run.slice(0, start))
    const core = run.slice(start, end)
    if (core.filter((m) => !isReasoning(m)).length >= (foldEveryRun ? 1 : 2)) {
      items.push({ kind: 'rollup', members: core })
    } else {
      emitLoose(core)
    }
    emitThoughts(run.slice(end))
    run = []
  }
  const decided = new Set(
    parts.flatMap((p) => (p.kind === 'tool_call' && p.decision ? [p.id] : [])),
  )
  const drawnByHost = new Set(
    parts.flatMap((p) =>
      p.kind === 'tool_call' && hostDrawn(p.name) && !joinsRollup(p) ? [p.id] : [],
    ),
  )
  const joinsRun = (part: ToolCallPart) =>
    (foldEveryRun ? part.status !== 'waiting' : part.status === 'ok') &&
    (!part.decision || plainApproval(part.decision))
  parts.forEach((part, index) => {
    // An answered approval for a call that records its decision says nothing the call's own line doesn't.
    if (part.kind === 'approval' && part.resolved && decided.has(part.toolCallId ?? part.id)) {
      return
    }
    if (part.kind === 'approval' && drawnByHost.has(part.id)) {
      return
    }
    if (
      part.kind === 'reasoning' ||
      (part.kind === 'tool_call' &&
        joinsRun(part) &&
        !drawnByHost.has(part.id) &&
        isGroupableTool(part.name))
    ) {
      run.push({ part, index })
      return
    }
    flush()
    const last = items[items.length - 1]
    if (part.kind === 'subagent' && part.background) {
      if (last?.kind === 'launch') {
        last.parts.push(part)
        last.last = index
      } else {
        items.push({ kind: 'launch', parts: [part], index, last: index })
      }
      return
    }
    items.push({ kind: 'single', part, index })
  })
  flush()
  return foldEveryRun ? items : groupRepeatedCalls(items)
}

/** Background subagents as they were launched: their names, with no state, as each reports back on its own line. */
function LaunchGroup({ parts }: { parts: SubagentPart[] }) {
  const t = useChatConfig().strings.agentTranscript
  return (
    <div className="py-1.5 text-sm" data-testid="subagent-launch">
      <div className="flex min-h-6 items-start gap-2">
        <span aria-hidden="true" className="leading-5 theme-muted-text">
          ●
        </span>
        <span className="text-[13px] leading-5 font-semibold">
          {t.backgroundLaunched(parts.length)}
        </span>
      </div>
      <ul className="ml-5 font-mono text-[13px] leading-5">
        {parts.map((p, i) => {
          const color = agentColorHex(p.color)
          return (
            <li key={p.id} className="flex min-w-0 gap-1.5">
              <span aria-hidden="true" className="theme-muted-text">
                {i === parts.length - 1 ? '└' : '├'}
              </span>
              <span
                className="min-w-0 truncate font-semibold"
                style={color ? { color } : undefined}
              >
                {p.description || p.id}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** An allowed call with nothing more to say, which reads fine once its run is opened. */
function plainApproval(d: ToolDecision): boolean {
  return d.status === 'approved' && !d.note
}

function reviewerApproval(d: ToolDecision): boolean {
  return d.by === 'auto-reviewer' && plainApproval(d)
}

/** A call that can share a row with the same tool's calls beside it: never one
 *  still running, so its progress stays in view, one waiting on an answer, or
 *  one whose decision line names who answered it. */
function foldableCall(item: RenderItem): ToolCallPart | null {
  return item.kind === 'single' &&
    item.part.kind === 'tool_call' &&
    (item.part.status === 'ok' || item.part.status === 'error') &&
    !item.part.decision
    ? item.part
    : null
}

function groupRepeatedCalls(items: RenderItem[]): RenderItem[] {
  const out: RenderItem[] = []
  let i = 0
  while (i < items.length) {
    const item = items[i] as RenderItem
    const first = foldableCall(item)
    let j = i + 1
    while (first && j < items.length && foldableCall(items[j] as RenderItem)?.name === first.name) {
      j++
    }
    if (j - i >= 2) {
      out.push({
        kind: 'calls',
        members: items.slice(i, j).map((m) => {
          const single = m as { part: ToolCallPart; index: number }
          return { part: single.part, index: single.index }
        }),
      })
    } else {
      out.push(item)
    }
    i = j
  }
  return out
}

// A new call in a folded run keeps to the run's line this long, so a quick one never flashes under it.
const HOLD_RUNNING_CALL_MS = 1000

// A call runs this long before its run's line shows its time, so a quick one never flashes a clock.
const SHOW_RUNNING_TIME_MS = 2000

// A folded run's running call shows this much of a long command; the rest opens with the run.
const RUNNING_CALL_LINES = 10

function HeldCall({ show, children }: { show: boolean; children: ReactNode }) {
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), HOLD_RUNNING_CALL_MS)
    return () => clearTimeout(timer)
  }, [])
  return show || waited ? children : null
}

function isRunningCall(m: RunMember): m is CallMember {
  return m.part.kind === 'tool_call' && m.part.status === 'running'
}

/** A call that went wrong on its own: not one a person declined or stopped, nobody could
 *  approve, or whose end never came. */
function failedCall(m: RunMember): boolean {
  return (
    m.part.kind === 'tool_call' && m.part.status === 'error' && !endedUnrun(m.part.result ?? '')
  )
}

/** A call that never ran to an end of its own, which reads as neither failed nor done. */
function endedUnrun(result: string): boolean {
  return resultNotRun(result) || result === UNFINISHED_CALL_RESULT
}

function RunningTime({ startedAt }: { startedAt: string }) {
  const elapsed = useElapsed(startedAt)
  return elapsed !== null && elapsed >= SHOW_RUNNING_TIME_MS ? (
    <span className="theme-muted-text">
      {' · '}
      {formatDuration(elapsed)}
    </span>
  ) : null
}

/** A call still running in a folded run, hung under the run's line: dim until the pointer is on
 *  it, and a click opens the run, whose line is the keyboard's way in. */
function RunningCallRow({
  part,
  message,
  onOpen,
}: {
  part: ToolCallPart
  message: PartRendererProps['message']
  onOpen: () => void
}) {
  const { strings, slots } = useChatConfig()
  const t = strings.agentTranscript
  const presentation = slots.toolPresentation?.(part, message)
  const Footer = slots.toolFooters?.[part.name]
  const lines = (presentation?.label ?? runningCallLabel(part.name, part.args)).split('\n')
  const more = lines.length - RUNNING_CALL_LINES
  return (
    <div
      className="ml-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 text-[13px] leading-5"
      data-testid="running-call"
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer's way to open the run; its line is the keyboard's and the screen reader's */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the run's line opens it from the keyboard */}
      <div
        className="col-span-2 grid cursor-pointer grid-cols-subgrid theme-muted-text hover:theme-text"
        onClick={onOpen}
      >
        {/* biome-ignore lint/style/noJsxLiterals: a gutter glyph, not words */}
        <span aria-hidden="true">⎿</span>
        {/* Clamped to RUNNING_CALL_LINES rows as well as cut to that many lines, so one long line that wraps can't outgrow the cut. */}
        <span
          className={cx(
            'min-w-0 line-clamp-10 whitespace-pre-wrap break-words',
            !presentation && 'font-mono',
          )}
        >
          <MarkedText text={lines.slice(0, RUNNING_CALL_LINES).join('\n')} />
        </span>
        {more > 0 && <div className="col-start-2 text-xs">{t.moreLines(more)}</div>}
      </div>
      {part.argsRewritten && (
        <div className="col-start-2 text-xs theme-muted-text">{t.argsRewritten}</div>
      )}
      {part.decision && reviewerApproval(part.decision) && (
        <div className="col-span-2 grid grid-cols-subgrid text-xs theme-muted-text">
          {/* biome-ignore lint/style/noJsxLiterals: a gutter glyph, not words */}
          <span aria-hidden="true">⎿</span>
          <span>{t.allowedByReviewer}</span>
        </div>
      )}
      {Footer && (
        <div className="col-start-2 min-w-0">
          <Footer part={part} message={message} />
        </div>
      )}
    </div>
  )
}

// Runs whose calls have been drawn, by their members.
const drawnRuns = new WeakSet<RunMember[]>()

function RollupGroup({
  members,
  message,
  foldEveryRun,
}: {
  members: RunMember[]
  message: PartRendererProps['message']
  foldEveryRun: boolean
}) {
  const { strings, slots } = useChatConfig()
  const owners = useMemo(() => groupOwners(members), [members])
  const [open, setOpen] = useExpandable(owners, 'rollup')
  // A long turn folds thousands of calls that are never looked at, so a run's members are
  // drawn when it is first opened.
  const [opened, setOpened] = useState(open)
  if (open && !opened) {
    setOpened(true)
  }
  useEffect(() => {
    if (opened) {
      drawnRuns.add(members)
    }
  }, [opened, members])
  const live = members.filter(isRunningCall)
  const settled = members.filter((m) => !isRunningCall(m))
  const running = live.length > 0
  // The time is the newest call's, not the run's: a call that just started shows none yet.
  const newest = live.at(-1)?.part
  const failed = running ? 0 : members.filter(failedCall).length
  const builtin: string[] = []
  const named = new Map<string, { count: number; rollup: (count: number) => string }>()
  for (const m of members) {
    if (m.part.kind !== 'tool_call') {
      continue
    }
    const rollup = slots.toolPresentation?.(m.part, m.from ?? message)?.rollup
    if (!rollup) {
      builtin.push(m.part.name)
      continue
    }
    const entry = named.get(m.part.name) ?? { count: 0, rollup }
    named.set(m.part.name, { ...entry, count: entry.count + 1 })
  }
  const namedClauses = [...named.values()].map((n) => n.rollup(n.count))
  const allNamed = named.size > 0 && builtin.length === 0
  // The message is new for every token of a reply streaming after a run that takes it, while what
  // the sentence says only moves with the run's calls: wording it counts each kind in the
  // reader's language, for every run of a long turn.
  const said = JSON.stringify([namedClauses, builtin])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `said` is the clauses and the tools, by value
  const sentence = useMemo(() => {
    const clauses = [
      ...namedClauses,
      ...(foldEveryRun
        ? runClauses(builtin, running, strings.tools)
        : rollupClauses(builtin, strings.tools)),
    ]
    return clauses.length ? `${strings.tools.rollup.sentence(clauses)}${running ? '…' : ''}` : ''
  }, [said, strings.tools, foldEveryRun, running])
  return (
    <div className="py-1.5 text-sm" data-testid="tool-rollup">
      <Disclosure
        open={open}
        onOpenChange={setOpen}
        // Once drawn, members stay mounted so their own expand state survives refolding.
        keepMounted={opened}
        summaryClassName={rowSummaryClasses}
        summary={
          <>
            {running && !open ? (
              // Folded, the line stands for the calls in flight, whose own blocks would spin.
              <Loader inline decorative size={14} color="var(--theme-muted-text-color)" />
            ) : (
              // Kept for alignment: a run that may hold a failure must not read as a success.
              <span
                className={cx(
                  'leading-none',
                  foldEveryRun ? 'invisible' : 'text-(--theme-success)',
                )}
                aria-hidden="true"
              >
                ●
              </span>
            )}
            <span
              className={cx(
                'text-[13px] min-w-0',
                // The row is all a folded run shows, so it wraps rather than losing its end.
                !foldEveryRun && 'truncate',
                !allNamed && 'font-mono',
                // Working, the line reads plain; once done, it steps back.
                allNamed || running ? 'theme-text' : 'theme-muted-text',
              )}
            >
              {sentence}
              {newest?.startedAt && <RunningTime startedAt={newest.startedAt} />}
              {failed > 0 && (
                <span className="text-(--theme-error-text)">
                  {' · '}
                  {strings.agentTranscript.failedCount(failed)}
                </span>
              )}
            </span>
          </>
        }
        panelClassName="ml-1.5 mt-0.5 rounded-md bg-(--theme-muted-panel-bg)/40 px-2"
      >
        {settled.map((m) => (
          <PartDispatch key={m.index} part={m.part} message={m.from ?? message} />
        ))}
      </Disclosure>
      {live.map((m) => (
        <HeldCall key={m.index} show={open}>
          {open ? (
            <PartDispatch part={m.part} message={m.from ?? message} />
          ) : (
            <RunningCallRow
              part={m.part}
              message={m.from ?? message}
              onOpen={() => setOpen(true)}
            />
          )}
        </HeldCall>
      ))}
    </div>
  )
}

/** A run of calls folded into one line. A reply streaming after it hands it a new message for
 *  every token, which a folded run of finished calls doesn't draw: it shows only its line, which
 *  words its calls. One whose calls are drawn, or still running, takes each message. */
const FoldedRun = memo(
  RollupGroup,
  (before, after) =>
    before.members === after.members &&
    before.foldEveryRun === after.foldEveryRun &&
    (before.message === after.message ||
      (!drawnRuns.has(after.members) && !after.members.some(isRunningCall))),
)

/** Files a run of file calls named; a call that names none counts as its own. */
function filesNamed(parts: ToolCallPart[]): number {
  const paths = new Set<string>()
  let unnamed = 0
  for (const part of parts) {
    const path = parseEditArgs(part.args)?.path
    if (typeof path === 'string' && path !== '') {
      paths.add(path)
    } else {
      unnamed++
    }
  }
  return paths.size + unnamed
}

/** A folded row's words for a built-in tool. File tools count what went
 *  through, since their words claim it was done; the rest count every call. */
function callGroupLabel(
  name: string,
  parts: ToolCallPart[],
  t: ChatStrings['agentTranscript'],
  tools: ChatStrings['tools'],
): string {
  const done = parts.filter((p) => p.status !== 'error')
  const tool = toolHeaderFor(name).label
  if (done.length === 0) {
    return t.failedGroup(tool, parts.length)
  }
  switch (name) {
    case 'EditFile':
      return t.editGroup(done.length)
    case 'WriteFile':
      return t.writeGroup(filesNamed(done))
    case 'ReadFile':
      return tools.rollup.sentence([tools.rollup.read(filesNamed(done))])
    default:
      return t.callGroup(tool, parts.length)
  }
}

/** Calls to one tool in a row, folded into one line that counts them and their
 *  failures. Folded, it still shows what a host drew for each call, such as a
 *  table, so results stay in view; calls with nothing drawn show nothing. */
function CallGroup({
  members,
  message,
}: {
  members: CallMember[]
  message: PartRendererProps['message']
}) {
  const { strings, slots } = useChatConfig()
  const t = strings.agentTranscript
  const owners = useMemo(() => groupOwners(members), [members])
  const [open, setOpen] = useExpandable(owners, 'group')
  const name = members[0]?.part.name ?? ''
  const Tool = slots.toolRenderers?.[name]
  const header = toolHeaderFor(name)
  const first = members[0]
  const presentation = first
    ? slots.toolPresentation?.(first.part, first.from ?? message)
    : undefined
  // Named calls fold to their labels and summaries; their drawings open with the row.
  const drawnFolded = Tool
    ? members.filter(({ part, from }) => {
        const p = slots.toolPresentation?.(part, from ?? message)
        return !p || p.open
      })
    : []
  const failed = members.filter((m) => m.part.status === 'error').length
  const allFailed = failed === members.length
  const status = allFailed ? 'error' : 'ok'
  const named = presentation?.group?.(members.length)
  const label =
    named ??
    callGroupLabel(
      name,
      members.map((m) => m.part),
      t,
      strings.tools,
    )
  // A built-in row whose calls all failed says so in its label already.
  const showFailed = failed > 0 && (!allFailed || named !== undefined)
  return (
    <div className="py-1.5 text-sm" data-testid="tool-call-group">
      <Disclosure
        open={open}
        onOpenChange={setOpen}
        keepMounted
        summaryClassName={rowSummaryClasses}
        summary={
          <>
            <ToolStatusDot part={{ ...(members[0]?.part as ToolCallPart), status }} />
            <span
              className={cx(
                'text-[13px] leading-5 min-w-0 truncate',
                presentation?.group ? 'theme-text' : 'font-mono',
              )}
            >
              {label}
              {showFailed && (
                <span className="text-(--theme-error-text)">
                  {' · '}
                  {t.failedCount(failed)}
                </span>
              )}
            </span>
          </>
        }
        panelClassName="ml-1.5 mt-0.5 rounded-md bg-(--theme-muted-panel-bg)/40 px-2"
      >
        {members.map((m) => (
          <PartDispatch key={m.index} part={m.part} message={m.from ?? message} />
        ))}
      </Disclosure>
      {!open &&
        Tool &&
        drawnFolded.map(({ part, index, from }) => {
          const args = summarizeToolArgs(header.arg, part.args, header.argOnly)
          return (
            // Hidden whole when the host drew nothing for this call.
            <div key={index} className="mt-1.5 min-w-0 sm:ml-5 has-[>[data-drawing]:empty]:hidden">
              {args && <div className="truncate font-mono text-xs theme-muted-text">{args}</div>}
              <div data-drawing className="mt-1">
                <Tool part={part} message={from ?? message} />
              </div>
            </div>
          )
        })}
    </div>
  )
}

export default function AgentMessageParts({
  message,
  isStreaming,
  onApprovalAnswer,
  foldEveryRun = false,
  seam,
}: {
  message: PartRendererProps['message']
  isStreaming?: boolean
  onApprovalAnswer?: PartRendererProps['onApprovalAnswer']
  /** Draws the transcript as a terminal does: every run of tool calls folds
   *  from its first call, failures and running calls included, and a thought
   *  shows whole while it streams. */
  foldEveryRun?: boolean | undefined
  /** The message's share of a reply that continues across messages. */
  seam?: PartsSeam | undefined
}) {
  const own = message.parts ?? []
  // A slice of a long reply draws its own parts, but a host is handed the reply it gave.
  const reply = replyOf(message)
  const { slots } = useChatConfig()
  const toolRenderers = slots.toolRenderers
  const toolPresentation = slots.toolPresentation
  const lead = seam?.lead.length ?? 0
  const drawnBefore = useRef<RenderItem[]>([])
  const parts = useMemo(
    () => (seam ? [...seam.lead.map((l) => l.part), ...own.slice(0, own.length - seam.cut)] : own),
    [own, seam],
  )
  const items = useMemo(() => {
    const from = (index: number) => replyOf(seam?.lead[index]?.message ?? message)
    const leadOf = lead > 0 ? new Map(seam?.lead.map((l) => [l.part, l.message])) : undefined
    const built = buildRenderItems(
      parts,
      (name) => !!toolRenderers?.[name],
      (part) => {
        const p = toolPresentation?.(part, replyOf(leadOf?.get(part) ?? message))
        return !!p?.rollup && !p.open
      },
      foldEveryRun,
    )
    // Indexes count from the message's own first part, so its rows keep their keys as the
    // parts before them arrive.
    const placed = lead > 0 ? built.map((item) => moved(item, -lead, from)) : built
    return keepRuns(drawnBefore.current, placed)
  }, [parts, message, seam, lead, toolRenderers, toolPresentation, foldEveryRun])
  useEffect(() => {
    drawnBefore.current = items
  }, [items])
  const lastIndex = parts.length - lead - 1
  // A group that starts in the message before keeps the key it had before that message arrived.
  const key = (index: number) => Math.max(index, 0)
  return (
    <div className="w-full" data-testid="agent-parts">
      {items.map((item) =>
        item.kind === 'rollup' ? (
          <FoldedRun
            key={key(item.members[0]?.index ?? 0)}
            members={item.members}
            message={reply}
            foldEveryRun={foldEveryRun}
          />
        ) : item.kind === 'calls' ? (
          <CallGroup
            key={key(item.members[0]?.index ?? 0)}
            members={item.members}
            message={reply}
          />
        ) : item.kind === 'launch' ? (
          <LaunchGroup key={key(item.index)} parts={item.parts} />
        ) : item.kind === 'reasoning' ? (
          <ReasoningBlock
            key={key(item.index)}
            part={mergeReasoning(item.parts)}
            isStreaming={(isStreaming ?? false) && item.index + item.parts.length - 1 === lastIndex}
            whole={foldEveryRun}
          />
        ) : (
          <PartDispatch
            key={item.index}
            part={item.part}
            message={reply}
            isStreaming={(isStreaming ?? false) && item.index === lastIndex}
            {...(onApprovalAnswer ? { onApprovalAnswer } : {})}
          />
        ),
      )}
    </div>
  )
}
