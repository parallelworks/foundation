export {
  type DiffToken,
  languageForPath,
  tokenizeDiffLines,
} from './agent/diffHighlight'
export { default as AllocationSelector, useChatAllocations } from './components/AllocationSelector'
export {
  default as AttachmentImageViewer,
  type ViewableImage,
} from './components/AttachmentImageViewer'
export { default as AttachmentManager } from './components/AttachmentManager'
export {
  type Attachment,
  type AttachmentUploadHandle,
  default as AttachmentUpload,
} from './components/AttachmentUpload'
export { default as ActivityLine } from './components/agent/ActivityLine'
export {
  default as AgentMessageParts,
  ExpandAllProvider,
} from './components/agent/AgentMessageParts'
export { ApprovalBlock } from './components/agent/ApprovalBlock'
export { default as EffortPicker } from './components/agent/EffortPicker'
export { default as PermissionPicker } from './components/agent/PermissionPicker'
export { MarkedText, ShownText } from './components/agent/ShownText'
export { default as BlockedGroupBanner } from './components/BlockedGroupBanner'
export { default as BranchNavigator } from './components/BranchNavigator'
export { default as ChatEmptyState } from './components/ChatEmptyState'
export {
  type ChatInputHandle,
  type ComposerFiles,
  default as ChatInput,
} from './components/ChatInput'
export {
  CHAT_COLUMN_SCOPE,
  ConversationLayout,
  DRAWER_BELOW_PX,
  default as ChatLayout,
  type SidebarMode,
} from './components/ChatLayout'
// Named ChatMessageView so it doesn't shadow the ChatMessage type from
// './types' at the package entry point.
export {
  default as ChatMessageView,
  type MessageAction,
  type MessageActions,
} from './components/ChatMessage'
export type { UnsentMessage } from './components/ChatMessageList'
export { default as ChatMessageList } from './components/ChatMessageList'
export { default as ChatSidebar } from './components/ChatSidebar'
export {
  default as ChatStage,
  StageList,
  StageListRowContent,
  stageListRowClassName,
} from './components/ChatStage'
export { default as ChatThread } from './components/ChatThread'
export {
  ComposerContext,
  ComposerControls,
  ComposerSettings,
  ComposerUsage,
  ConnectToolsLink,
  ManageProvidersLink,
} from './components/ComposerChrome'
export { type ComposerImage, ComposerImages } from './components/ComposerImages'
export { readDraft } from './components/chatDraft'
export {
  type ConversationGroupKey,
  groupConversationsByDate,
  useConversationActions,
} from './components/conversationActions'
export { default as DragOverlay } from './components/DragOverlay'
export { ImageUploadProgress } from './components/ImageUploadProgress'
export {
  default as ModelSelector,
  getProviderKeyFromModelId,
} from './components/ModelSelector'
export { default as ProviderIssueBanner } from './components/ProviderIssueBanner'
export {
  default as SessionView,
  type SessionViewHandle,
  type SessionViewProps,
} from './components/SessionView'
export {
  default as ShareDialog,
  ShareButton,
} from './components/ShareDialog'
export {
  type SlashArgumentCompletion,
  type SlashCommandOption,
  type SlashMenuConfig,
  slashMatches,
} from './components/SlashMenu'
export type { ComposerHistory } from './components/useComposerHistory'
export {
  ChatProvider,
  type ChatProviderProps,
  type ChatStream,
  useChat,
  useChatStream,
} from './core/ChatProvider'
export type { PartRendererProps, ToolFooterProps, ToolRendererProps } from './core/config'
export {
  type ChatLinkProps,
  type ChatUIConfig,
  resolveChatConfig,
  useChatConfig,
} from './core/config'
export { FIND_IN_TRANSCRIPT_EVENT, FOCUS_SIDEBAR_SEARCH_EVENT } from './core/events'
export { getGreeting } from './core/greeting'
export { KeyboardShortcutsProvider } from './core/KeyboardShortcutsProvider'
export type { SidebarPresentation, SidebarState } from './core/sidebarState'
export { default as useDragDrop } from './core/useDragDrop'
export {
  type LoadReply,
  lastAssistantContent,
  replyText,
  useConversationShortcuts,
  useKeyboardShortcuts,
  wholeReplyText,
} from './core/useKeyboardShortcuts'
export * from './headless'
export { type ChatStrings, defaultChatStrings } from './strings'
export {
  ConversationSidebar,
  type ConversationSidebarGroup,
  sidebarDrawerProps,
} from './ui/ConversationSidebar'
export { NoticeBar, NoticeCard, type NoticeTone, OutputCard } from './ui/Notice'
export {
  RenameDialog,
  type RowDeleteRequest,
  type RowDialogStrings,
  type SessionMenuAction,
  SidebarEmpty,
  SidebarGroupHeading,
  SidebarPanel,
  SidebarRailItem,
  SidebarRow,
  SidebarRowBody,
  type SidebarRowShortcut,
  SidebarRowTitle,
  SidebarToggle,
  useRowDialogs,
  useSessionMenu,
} from './ui/sidebar'
export { isMac } from './utils'
