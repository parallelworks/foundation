import { DateTime } from 'luxon'
import { useEffect, useId, useState } from 'react'
import { fieldBox } from '../../../components/fieldBox'
import { focusOnMount } from '../../../components/focus'
import { useStrings } from '../../../components/Provider'
import { cx } from '../../../cx'
import { CheckIcon } from '../../../icons'
import { hiddenCount } from '../../agent/toolfmt'
import { type PartRendererProps, useChatConfig } from '../../core/config'
import type { ApprovalPart } from '../../types'
import Markdown from '../../ui/Markdown'
import { chatProseClasses } from '../../ui/prose'
import { AskAnswered, AskApproval } from './AskApproval'
import { SendingMark, useAnswerSending } from './answerSending'
import { holdsMarks, runOrder, ShownText } from './ShownText'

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
            holdsMarks,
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
