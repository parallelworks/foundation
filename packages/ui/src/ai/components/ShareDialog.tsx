import { Suspense, useEffect, useState } from 'react'
import { ConfirmModal } from '../../components/ConfirmModal'
import { Loader } from '../../components/Loader'
import { LoadBoundary, onDemand } from '../../components/onDemand'
import { useStrings } from '../../components/Provider'
import { useRetryOnOpen } from '../../components/useRetryOnOpen'
import { ShareIcon } from '../../icons'
import { useChat } from '../core/ChatProvider'
import { useChatConfig } from '../core/config'
import type { ShareDialogProps } from './ShareDialogImpl'

// The dialog and its pickers only show once someone shares, so they load when it is about to open.
const shareDialog = onDemand(() => import('./ShareDialogImpl'))

export const preloadShareDialog = shareDialog.preload

/** Who a conversation is shared with: the organization, and groups each with
 *  view or collaborate access. Its code loads as it first opens. */
export default function ShareDialog(props: ShareDialogProps) {
  const { adapter } = useChat()
  // Kept once opened, so it closes with its animation and opens again at once.
  const [opened, setOpened] = useState(props.isOpen)
  if (props.isOpen && !opened) {
    setOpened(true)
  }
  if (!adapter.sharing || !opened) {
    return null
  }
  return <LoadedShareDialog {...props} />
}

// Mounted as it first opens, so a dialog loaded ahead, from a hover, draws at once.
function LoadedShareDialog({ conversationId, isOpen, onClose }: ShareDialogProps) {
  const { Part: Dialog, attempt, retry: reload } = shareDialog.usePart('default')
  // It stays mounted once opened, so a failure is tried again as Share opens it again.
  const { onError, retry } = useRetryOnOpen(isOpen, reload)
  return (
    <LoadBoundary
      key={attempt}
      onError={onError}
      failed={<ShareDialogStandIn isOpen={isOpen} onClose={onClose} onRetry={retry} />}
    >
      <Suspense fallback={<ShareDialogStandIn isOpen={isOpen} onClose={onClose} />}>
        <Dialog conversationId={conversationId} isOpen={isOpen} onClose={onClose} />
      </Suspense>
    </LoadBoundary>
  )
}

/** The dialog's frame while its code downloads, as it looks while it reads who has access; with
 *  `onRetry`, the download failed, and it says so with Retry in place of Save. */
export function ShareDialogStandIn({
  isOpen,
  onClose,
  onRetry,
}: {
  isOpen: boolean
  onClose: () => void
  onRetry?: (() => void) | undefined
}) {
  const { strings } = useChatConfig()
  const { common } = useStrings()
  const t = strings.shareConversation
  return (
    <ConfirmModal
      open={isOpen}
      onClose={onClose}
      align="center"
      title={t.title}
      confirmLabel={onRetry ? common.retry : common.save}
      cancelLabel={common.cancel}
      onConfirm={() => onRetry?.()}
      confirmDisabled={!onRetry}
      closeOnConfirm={false}
    >
      {onRetry ? (
        <p role="alert" className="text-sm text-(--theme-error-text)">
          {t.dialogFailed}
        </p>
      ) : (
        <div className="py-4">
          <Loader size={24} label={common.loading} />
        </div>
      )}
    </ConfirmModal>
  )
}

/** Opens the share dialog, whose code starts loading as the pointer or focus reaches it. */
export function ShareButton({
  conversationId,
  disabled = false,
}: {
  conversationId: string
  disabled?: boolean
}) {
  const { strings } = useChatConfig()
  const { adapter, tools } = useChat()
  const [isOpen, setIsOpen] = useState(false)
  const shared = useShared(conversationId, tools.length > 0 && !isOpen)

  if (!adapter.sharing) {
    return null
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        onPointerEnter={preloadShareDialog}
        onFocus={preloadShareDialog}
        disabled={disabled}
        className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] theme-muted-text transition-colors hover:theme-muted-panel hover:theme-text disabled:opacity-50"
        title={strings.shareConversation.shareButton}
      >
        <ShareIcon className="h-3 w-3" />
        {strings.shareConversation.shareButton}
      </button>
      {shared && <ToolResultsSharedNote />}
      <ShareDialog
        conversationId={conversationId}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
      />
    </>
  )
}

/** Says that tool results in a shared conversation are visible to the
 *  people it is shared with. */
export function ToolResultsSharedNote() {
  const { strings } = useChatConfig()
  return (
    <span className="text-[11px] theme-muted-text">
      {strings.shareConversation.toolResultsShared}
    </span>
  )
}

/** Whether anyone else can read the conversation, checked while `check` is
 *  true: tool results in it are visible to them. */
function useShared(conversationId: string, check: boolean): boolean {
  const { adapter } = useChat()
  const sharing = adapter.sharing
  const [shared, setShared] = useState(false)
  useEffect(() => {
    if (!check || !sharing) {
      return
    }
    let current = true
    sharing.listPermissions(conversationId).then(
      (permissions) => {
        if (current) {
          setShared(permissions.length > 0)
        }
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [conversationId, check, sharing])
  return shared
}
