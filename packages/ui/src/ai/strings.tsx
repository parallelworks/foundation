import type { ReactNode } from 'react'
import type { HiddenKind } from './agent/toolfmt'
import { countOf, defaultToolStrings, type ToolStrings } from './agent/toolStrings'

// English defaults for the package's user-facing strings. Hosts localize by
// passing overrides through ChatUIConfig.strings.

export interface ChatStrings {
  shareConversation: {
    title: string
    loadError: string
    saveSuccess: string
    orgAccess: string
    orgCanView: string
    allowCollaboration: string
    groupAccess: string
    noGroups: string
    viewOnly: string
    canCollaborate: string
    addGroups: string
    info: ReactNode
    shareButton: string
    /** Beside the share button in a shared conversation that can use tools. */
    toolResultsShared: string
    /** In place of the dialog's settings, when its code fails to download. */
    dialogFailed: string
  }
  blockedGroup: {
    title: (group: string) => string
    message: string
  }
  providerIssue: {
    keyRejected: string
    unreachable: string
    keyRejectedHint: string
    unreachableHint: string
    bannerKeyRejected: (provider: string) => string
    bannerUnreachable: (provider: string) => string
  }
  modelPicker: {
    /** Names the picker for assistive technology. */
    choose: string
    select: string
    search: string
    loading: string
    failed: string
    none: string
    /** Beside a provider another user registered and shared with the reader. */
    sharedBy: (owner: string) => string
    /** Beside a session whose models are still loading. */
    connecting: string
    /** Beside a session whose service did not answer. */
    notResponding: string
    /** Links the provider's settings from its issue banner, for its owner. */
    manageProvider: string
    /** Sending before a model is chosen. */
    selectFirst: string
  }
  composerMenu: {
    /** Names the composer's + button while it opens a menu of files and tools. */
    label: string
    /** Opens the attachments panel from the menu. */
    addFiles: string
    /** Heads the host's tools in the menu, and names the + when it holds only tools. */
    tools: string
    /** Beside the + while the reader has turned some of the host's tools off. */
    someToolsOff: string
    /** Beside Tools: how many of the host's tools are on. */
    toolsOn: (enabled: number, total: number) => string
    /** Under the title of the modal that lists every tool. */
    toolsDescription: string
    searchTools: string
    /** The modal's search matched no tool. */
    noToolsMatch: string
    turnAllOn: string
    turnAllOff: string
    allTools: string
    lookups: string
    turnShownOn: string
    turnShownOff: string
    toolsEnabled: (enabled: number, total: number) => string
    /** Closes the tools modal; each switch takes effect as it is flipped. */
    done: string
    /** Marks a tool whose calls wait for the reader's approval. */
    asksFirst: string
  }
  allocationPicker: {
    choose: string
    placeholder: string
    search: string
    usage: (used: string, total: string) => string
  }
  queue: {
    remove: string
    /** Under a message that goes out once the running reply finishes. */
    waiting: string
    /** Under a message a steering host hands to the agent between steps. */
    waitingNextStep: string
    /** Under a message the host has already handed to the running turn. */
    handedOver: string
    /** Under the last queued message of a host that can take them back: puts
     *  every one still waiting back in the composer to edit. */
    edit: string
    /** Names that button for assistive technology. */
    editLabel: string
    /** The composer's placeholder while messages wait, where ↑ takes them back. */
    editHint: string
    /** Under a message waiting for the agent's next step: hands it over at once. */
    sendNow: string
    sendingNow?: string
    /** Names that button for assistive technology. */
    sendNowLabel: string
    /** That button's tooltip. */
    sendNowHint: string
  }
  activity: {
    tokens: (input: string, output: string) => string
    stop: string
    /** The status words an agent's working line picks from, one per turn. */
    words: readonly string[]
    /** The working line while a call waits for the reader to allow it. */
    waitingForAnswer: string
  }
  emptyState: {
    // null renders the built-in time-of-day greeting.
    greeting: string | null
    modernSubtitle: string
    noProvidersTitle: string
    noProvidersBody: string
    addProvider: string
    sessionUnreachableTitle: (session: string) => ReactNode
    sessionUnreachableBody: string
  }
  input: {
    placeholder: string
    placeholderLoading: string
    placeholderNoProviders: string
    attachFiles: string
    stopGenerating: string
    sendMessage: string
    filesAttached: (count: number) => string
    /** In the slash menu while the host is still loading its commands. */
    loadingCommands: string
    /** Names the list of emoji offered while a `:shortcode` is typed. */
    emoji: string
    /** Marks a `!` line, which a composer with `shell` runs as a shell command. */
    shellMode: string
    /** Beside `shellMode` under the box: what Enter does with the command. */
    shellHint: string
  }
  paste: {
    title: string
    lines: (count: number) => string
    saving: string
    remove: string
  }
  thinking: {
    label: string
    ellipsis: string
    thoughtFor: (duration: string) => string
    /** A finished reasoning toggle's label when its duration is unknown. */
    thoughtProcess: string
    activity: string
    /** A finished turn's label when it ran tools without reasoning. */
    ranToolCalls: (count: number) => string
    /** The same, in a shared conversation, for a turn someone else started:
     *  its tools ran with that person's access. */
    ranToolCallsAs: (count: number, name: string) => string
  }
  thread: {
    viewOnly: string
    /** Names the thread, a live log of the conversation, for assistive technology. */
    label: string
    /** Names the pinned prompt, which returns to the message it shows. */
    jumpToPrompt: (text: string) => string
    /** Names the row above the first message while the messages before it load. */
    loadingEarlier: string
  }
  /** The bar that finds text in the transcript. */
  find: {
    /** Names the field, and is its placeholder. */
    label: string
    /** Which match is current, of how many. */
    count: (current: number, total: number) => string
    /** The same when there are more matches than the bar counts. */
    countCapped: (current: number, total: number) => string
    none: string
    previous: string
    next: string
    close: string
  }
  sidebar: {
    groupToday: string
    groupYesterday: string
    groupThisWeek: string
    groupThisMonth: string
    groupOlder: string
    untitled: string
    sharedWithYou: string
    openSidebar: string
    closeSidebar: string
    /** Names the drawer the list opens in on a narrow layout. */
    drawerLabel: string
    resizeLabel: string
    resizeHint: string
    newChat: string
    attachments: string
    connectTools: string
    manageProviders: string
    noConversations: string
    deleteTitle: string
    deleteBody: string
    renameTitle: string
    renameLabel: string
    renamePlaceholder: string
  }
  attachmentUpload: {
    fileTooLarge: (maxSize: string) => string
    maxFilesAllowed: (max: number) => string
    dropFilesHere: string
    releaseToUpload: string
    addFiles: string
    maxSizePerFile: (size: string) => string
    uploading: string
    /** On a file added where the chat has nowhere to upload it. */
    uploadUnavailable: string
  }
  attachmentManager: {
    title: string
    empty: string
    /** Names an image attachment that has no file name. */
    unnamedImage: string
    /** Names a file attachment that has no file name. */
    unnamedFile: string
    /** Opens an attachment's preview, given its name. */
    open: (name: string) => string
    /** Names an attachment's download link, given its name. */
    download: (name: string) => string
    /** Names an attachment's delete button, given its name. */
    remove: (name: string) => string
    /** Steps the image viewer back to the message's previous picture. */
    previousImage: string
    /** Steps the image viewer on to the message's next picture. */
    nextImage: string
    /** Where the shown picture falls among the message's pictures, such as "2 of 3". */
    imagePosition: (position: number, total: number) => string
    /** Says the image viewer is left showing a preview because the full image failed to load. */
    fullImageFailed: string
  }
  branch: {
    previous: string
    next: string
  }
  chrome: {
    searchPlaceholder: string
    searchLabel: string
    noMatches: string
    exportError: string
    jumpToLatest: string
    /** The copy shortcut's note when no reply has come yet. */
    noResponseToCopy: string
  }
  messageMeta: {
    stopped: string
    // {total} token count for the turn.
    tokens: (total: number) => string
    tokensBreakdown: (prompt: number, completion: number) => string
    /** What a message's copy button names: "Copy message", then "Copied message". */
    copyLabel: string
    edit: string
    regenerate: string
    editPlaceholder: string
    /** Under a failed message while the service's wait lasts; `time` reads the
     *  time left, "2h 47m", with the exact time on hover. */
    tryAgain: (time: ReactNode) => ReactNode
  }
  permissions: {
    choose: string
    readOnly: string
    acceptEdits: string
    auto: string
    bypassPermissions: string
    plan: string
    readOnlyHint: string
    acceptEditsHint: string
    autoHint: string
    bypassPermissionsHint: string
    planHint: string
    /** Under plan when the machine's ceiling, `ceiling` its label, is below it. */
    planAboveCeiling: (ceiling: string) => string
    /** Under plan when the machine does not accept plan. */
    planUnsupported: string
  }
  effort: {
    /** Names the picker, its panel and its slider for assistive technology. */
    choose: string
    /** Names the chip for assistive technology, since it shows the level alone. */
    named: (level: string) => string
    /** The chip and the panel's heading at each stop. */
    low: string
    medium: string
    high: string
    xhigh: string
    max: string
    /** Under the slider's two ends. */
    faster: string
    smarter: string
    /** In place of the slider, when its code fails to download. */
    sliderFailed: string
  }
  agentTranscript: {
    running: string
    done: string
    failed: string
    /** A failed call's row, with the first line of its error. */
    failedWith: (reason: string) => string
    /** Consecutive calls to one tool, folded into one row. */
    callGroup: (tool: string, count: number) => string
    /** A folded row of file edits, counting the ones that went through. */
    editGroup: (count: number) => string
    /** A folded row of file writes, counting the files written. */
    writeGroup: (files: number) => string
    /** A folded row whose calls all failed, named by the tool's label. */
    failedGroup: (tool: string, count: number) => string
    /** Beside a folded row: how many of its calls failed. */
    failedCount: (count: number) => string
    interrupted: string
    /** In a stopped subagent's outcome, "Failed (interrupted)". */
    interruptedReason: string
    /** While a reviewer decides on a subagent's calls, in place of its latest action. */
    reviewing: (count: number) => string
    /** A run of subagents started in the background, above their names. */
    backgroundLaunched: (count: number) => string
    /** After a call's arguments when a hook changed them before it ran. */
    argsRewritten: string
    noOutput: string
    diffTruncated: string
    /** Under a long tool result, how many of its lines are folded away. */
    moreLines: (count: number) => string
    /** Above a command's output, shown as plain lines, when the viewer for it fails to download. */
    outputViewerFailed: string
    /** Where an approval's block goes, when the block fails to download. */
    approvalFailed: string
    allowOnce: string
    allowDirectory: string
    deny: string
    allowCode: string
    denyCode: string
    allowPath: string
    denyPath: string
    allowCall: string
    denyCall: string
    denyWithFeedback: string
    feedbackPlaceholder: string
    answered: string
    /** Under a call someone answered: who allowed or denied it. */
    allowedBy: (name: string) => string
    /** Allowed after the reader changed the call's arguments. */
    allowedWithChangesBy: (name: string) => string
    deniedBy: (name: string) => string
    allowed: string
    allowedWithChanges: string
    denied: string
    allowedByReviewer: string
    deniedByReviewer: string
    approvalExpired: string
    approvalTimedOut: string
    reviewTimedOut: string
    reviewFailed: string
    writeOwnAnswer: string
    subagent: string
    tasks: string
    planPending: string
    approvalPending: string
    approvalOptions: string
    /** Names a question the agent waits on that has no heading of its own. */
    approvalLabel: string
    /** A call the reader approved or declined. */
    approvalAllowed: string
    approvalDenied: string
    /** A call nobody answered in time. */
    approvalRequestExpired: string
    /** In an approval whose text holds characters that show nothing, each marked where it is. */
    hiddenCharacters: (count: number) => string
    /** Names a marked character that changes the direction the text around it reads in. */
    hiddenDirection: (codePoint: string) => string
    /** Names a marked character that shows nothing. */
    hiddenInvisible: (codePoint: string) => string
    /** Names a marked character a terminal or interpreter acts on, such as a lone carriage return. */
    hiddenControl: (codePoint: string) => string
    /** Names a mark in text that only keeps where a hidden character was, not which one. */
    hiddenMark: string
    /** Names marks in a row in text that only keeps where hidden characters were. */
    hiddenMarks: (count: number) => string
    /** Names a look-alike space, one a shell doesn't split arguments on. */
    hiddenSpace: (codePoint: string) => string
    /** Names a run of hidden characters side by side: how many, the most telling kind among them, and
     *  up to four of its distinct code points, the most telling first; `more` when there are others. */
    hiddenRun: (count: number, kind: HiddenKind, codePoints: string[], more: boolean) => string
    /** A call only the person who asked for it may answer. */
    approvalWaitingOn: (name: string) => string
    /** Names the field for the reason a request is denied. */
    feedbackLabel: string
    /** Names the field for an answer of the reader's own. */
    ownAnswerLabel: string
    /** The field of a question that takes typed text alone. */
    typeYourAnswer: string
    /** Names the tabs of an ask's questions. */
    questionsLabel: string
    /** A question's tab when it has no header of its own. */
    questionTab: (n: number) => string
    /** Above an ask's buttons: how many of its questions have an answer. */
    answeredCount: (answered: number, total: number) => string
    submitAnswers: string
    /** Answers an ask by asking to talk its questions through instead. */
    chatAboutThis: string
    /** A question sent without an answer. */
    noAnswer: string
    /** In the preview pane, for an option that has no preview of its own. */
    noPreview: string
    /** Names the pane showing an option's preview. */
    previewOf: (label: string) => string
    /** Names the notes on a single-select question, in their field and under an answer. */
    notesLabel: string
    notesPlaceholder: string
    /** The button on a picked option that opens its notes, which N also opens. */
    addNotes: string
    /** An answer that is notes alone, which an answered ask shows over the notes. */
    notesOnly: string
    /** Read out in place of a task's checkbox glyph. */
    todoPending: string
    todoInProgress: string
    todoCompleted: string
  }
  /** One-line summaries of an agent's finished tool calls. */
  tools: ToolStrings
}

// The agent status words: one is picked per turn and held until it ends.
const activityWords: readonly string[] = [
  'Thinking',
  'Cogitating',
  'Pondering',
  'Percolating',
  'Ruminating',
  'Noodling',
  'Conjuring',
  'Simmering',
  'Marinating',
  'Tinkering',
  'Scheming',
  'Brewing',
  'Wrangling',
  'Finagling',
  'Spelunking',
  'Puttering',
  'Composing',
  'Synthesizing',
  'Deliberating',
  'Mulling',
  'Contemplating',
  'Vibing',
  'Whittling',
  'Concocting',
  'Formulating',
  'Hatching',
  'Herding',
  'Ideating',
  'Manifesting',
  'Moseying',
  'Musing',
  'Reticulating',
  'Schlepping',
  'Stewing',
  'Transmuting',
  'Wibbling',
  'Crunching',
  'Forging',
  'Cooking',
]

export const defaultChatStrings: ChatStrings = {
  shareConversation: {
    title: 'Share conversation',
    loadError: 'Failed to load sharing settings',
    saveSuccess: 'Sharing settings saved',
    orgAccess: 'Organization access',
    orgCanView: 'Anyone in the organization can view',
    allowCollaboration: 'Allow collaboration (edit messages)',
    groupAccess: 'Group access',
    noGroups: 'No groups have access yet',
    viewOnly: 'View only',
    canCollaborate: 'Can collaborate',
    addGroups: 'Add groups…',
    info: (
      <>
        <strong>View</strong> permission allows reading the conversation.
        <br />
        <strong>Collaborate</strong> permission allows adding messages.
      </>
    ),
    shareButton: 'Share conversation',
    toolResultsShared: "Tool results here are visible to the people it's shared with",
    dialogFailed: "Couldn't load the sharing settings.",
  },
  blockedGroup: {
    title: (group) => `Billing group \u201c${group}\u201d is over its allocation`,
    message:
      'It has reached its allocation limit. Messages to this provider are paused until your administrator increases the allocation.',
  },
  queue: {
    remove: 'Remove queued message',
    waiting: 'Queued \u00b7 sends when this reply finishes',
    waitingNextStep: 'Queued \u00b7 reaches the agent after its current step',
    handedOver: 'Sent to the running turn',
    edit: 'Edit',
    editLabel: 'Edit queued messages',
    editHint: 'Press ↑ to edit queued messages',
    sendNow: 'Send now',
    sendingNow: 'Sending…',
    sendNowLabel: 'Send queued messages now',
    sendNowHint: 'The agent reads it right away',
  },
  providerIssue: {
    keyRejected: 'API key rejected',
    unreachable: 'Endpoint unreachable',
    keyRejectedHint:
      'The provider rejected this connection\u2019s API key. Update the key in the provider settings to resume.',
    unreachableHint:
      'The provider\u2019s endpoint did not respond. Check the endpoint URL and network access.',
    bannerKeyRejected: (provider) => `API key rejected for \u201c${provider}\u201d`,
    bannerUnreachable: (provider) => `\u201c${provider}\u201d is unreachable`,
  },
  modelPicker: {
    choose: 'Model',
    select: 'Select a model',
    search: 'Search models\u2026',
    loading: 'Loading models\u2026',
    failed: 'Failed to load models',
    none: 'No models available',
    sharedBy: (owner) => `Shared by ${owner}`,
    connecting: 'Connecting\u2026',
    notResponding: 'Not responding',
    manageProvider: 'Manage provider',
    selectFirst: 'Select a model first',
  },
  composerMenu: {
    label: 'Add files and tools',
    addFiles: 'Add files',
    tools: 'Tools',
    someToolsOff: 'Some tools are off',
    toolsOn: (enabled, total) => `${enabled.toLocaleString()}/${total.toLocaleString()}`,
    toolsDescription: 'What the assistant may look up or do for you.',
    searchTools: 'Search tools',
    noToolsMatch: 'No tools match',
    turnAllOn: 'Turn all on',
    turnAllOff: 'Turn all off',
    allTools: 'All',
    lookups: 'Lookups',
    turnShownOn: 'Enable results',
    turnShownOff: 'Disable results',
    toolsEnabled: (enabled, total) =>
      `${enabled.toLocaleString()} of ${total.toLocaleString()} enabled`,
    done: 'Done',
    asksFirst: 'Asks first',
  },
  allocationPicker: {
    choose: 'Allocation',
    placeholder: 'Select allocation',
    search: 'Search allocations\u2026',
    usage: (used, total) => `${used} / ${total}`,
  },
  activity: {
    tokens: (input, output) => `↑${input} ↓${output} tokens`,
    stop: 'Stop',
    words: activityWords,
    waitingForAnswer: 'Waiting for your answer',
  },
  emptyState: {
    greeting: null,
    modernSubtitle: 'Pick a starter below or type a question to your selected model.',
    noProvidersTitle: 'No AI providers configured',
    noProvidersBody: 'To start chatting, add an AI provider.',
    addProvider: 'Add a provider',
    sessionUnreachableTitle: (session) => <>Session &ldquo;{session}&rdquo; is not reachable</>,
    sessionUnreachableBody:
      'The session may be offline or still starting up. You can select a different model to continue.',
  },
  input: {
    placeholder: 'Ask anything',
    placeholderLoading: 'Loading models\u2026',
    placeholderNoProviders: 'Add an AI provider to start chatting',
    attachFiles: 'Attach files',
    stopGenerating: 'Stop generating (Escape)',
    sendMessage: 'Send message (Enter)',
    filesAttached: (count) => `${countOf(count, 'file', 'files')} attached`,
    loadingCommands: 'Loading commands…',
    emoji: 'Emoji',
    shellMode: 'shell mode',
    shellHint: 'Enter runs it, and its output is added to the conversation',
  },
  paste: {
    title: 'Pasted text',
    lines: (count) => countOf(count, 'line', 'lines'),
    saving: 'Saving…',
    remove: 'Remove paste',
  },
  thinking: {
    label: 'Thinking',
    ellipsis: 'Thinking\u2026',
    thoughtFor: (duration) => `Thought for ${duration}`,
    thoughtProcess: 'Thought process',
    activity: 'Activity',
    ranToolCalls: (count) => `Ran ${countOf(count, 'tool call', 'tool calls')}`,
    ranToolCallsAs: (count, name) => `Ran ${countOf(count, 'tool call', 'tool calls')} as ${name}`,
  },
  thread: {
    viewOnly: 'You have view only access',
    label: 'Conversation',
    jumpToPrompt: (text) => `Go to message: ${text}`,
    loadingEarlier: 'Loading earlier messages',
  },
  find: {
    label: 'Find in conversation',
    count: (current, total) => `${current.toLocaleString()} of ${total.toLocaleString()}`,
    countCapped: (current, total) => `${current.toLocaleString()} of ${total.toLocaleString()}+`,
    none: 'No results',
    previous: 'Previous match',
    next: 'Next match',
    close: 'Close find',
  },
  sidebar: {
    groupToday: 'Today',
    groupYesterday: 'Yesterday',
    groupThisWeek: 'This week',
    groupThisMonth: 'This month',
    groupOlder: 'Older',
    untitled: 'Untitled',
    sharedWithYou: 'Shared with you',
    openSidebar: 'Open sidebar',
    closeSidebar: 'Close sidebar',
    drawerLabel: 'Conversations',
    resizeLabel: 'Resize conversation list',
    resizeHint: 'Drag to resize; double-click to reset',
    newChat: 'New chat',
    attachments: 'Attachments',
    connectTools: 'Connect tools',
    manageProviders: 'Manage providers',
    noConversations: 'No conversations yet',
    deleteTitle: 'Delete conversation',
    deleteBody: 'Are you sure you want to delete this conversation? This action cannot be undone.',
    renameTitle: 'Rename conversation',
    renameLabel: 'Conversation title',
    renamePlaceholder: 'Enter a new title',
  },
  attachmentUpload: {
    fileTooLarge: (maxSize) => `File too large. Maximum size is ${maxSize}`,
    maxFilesAllowed: (max) => `Maximum ${countOf(max, 'file', 'files')} allowed`,
    dropFilesHere: 'Drop files here',
    releaseToUpload: 'Release to upload',
    addFiles: 'Add files (drag or click)',
    maxSizePerFile: (size) => `Max ${size} per file`,
    uploading: 'Uploading…',
    uploadUnavailable: 'Attachments can’t be uploaded here',
  },
  attachmentManager: {
    title: 'Attachments',
    empty: 'No attachments yet',
    unnamedImage: 'Image attachment',
    unnamedFile: 'File',
    open: (name) => `Open ${name}`,
    download: (name) => `Download ${name}`,
    remove: (name) => `Delete ${name}`,
    previousImage: 'Previous image',
    nextImage: 'Next image',
    imagePosition: (position, total) => `${position.toLocaleString()} of ${total.toLocaleString()}`,
    fullImageFailed: "Couldn't load the full image. Showing a preview.",
  },
  branch: {
    previous: 'Previous branch',
    next: 'Next branch',
  },
  chrome: {
    searchPlaceholder: 'Search conversations',
    searchLabel: 'Search conversations (⌘/Ctrl+Shift+F)',
    noMatches: 'No conversations match your search',
    exportError: 'Failed to export conversation',
    jumpToLatest: 'Jump to latest',
    noResponseToCopy: 'No response to copy',
  },
  messageMeta: {
    stopped: 'Stopped',
    tokens: (total) => countOf(total, 'token', 'tokens'),
    tokensBreakdown: (prompt, completion) =>
      `${prompt.toLocaleString()} in · ${completion.toLocaleString()} out`,
    copyLabel: 'message',
    edit: 'Edit message',
    regenerate: 'Regenerate response',
    tryAgain: (time) => <>Try again in {time}.</>,
    editPlaceholder: 'Edit your message\u2026',
  },
  permissions: {
    choose: 'Choose what the agent may do',
    readOnly: 'Read only',
    acceptEdits: 'Accept edits',
    auto: 'Auto',
    bypassPermissions: 'Bypass permissions',
    plan: 'Plan',
    readOnlyHint: 'The workspace can be read but not changed.',
    acceptEditsHint:
      'File edits are applied without asking. The workspace can be changed without your review.',
    autoHint:
      'File edits are applied without asking. An automatic reviewer approves or denies most actions that would ask you.',
    bypassPermissionsHint:
      'Every action is taken without asking, including commands that change the system.',
    planHint: 'The workspace is left unchanged while a plan is drafted.',
    planAboveCeiling: (ceiling) =>
      `Unavailable: this machine's settings allow at most ${ceiling} from here.`,
    planUnsupported: 'Unavailable: this machine does not accept plan mode.',
  },
  effort: {
    choose: 'Effort',
    named: (level) => `Effort: ${level}`,
    low: 'low',
    medium: 'medium',
    high: 'high',
    xhigh: 'xhigh',
    max: 'max',
    faster: 'Faster',
    smarter: 'Smarter',
    sliderFailed: "Couldn't load the slider.",
  },
  agentTranscript: {
    running: 'Running…',
    done: 'Done',
    failed: 'Failed',
    failedWith: (reason) => `Failed: ${reason}`,
    callGroup: (tool, count) => `Ran ${tool} ${countOf(count, 'time', 'times')}`,
    editGroup: (count) => `Made ${countOf(count, 'edit', 'edits')}`,
    writeGroup: (files) => `Wrote ${countOf(files, 'file', 'files')}`,
    failedGroup: (tool, count) => `${tool} failed ${countOf(count, 'time', 'times')}`,
    failedCount: (count) => `${count} failed`,
    interrupted: 'Interrupted',
    interruptedReason: 'interrupted',
    reviewing: (count) =>
      count === 1
        ? 'Reviewing approval request'
        : `Reviewing ${countOf(count, 'approval request', 'approval requests')}`,
    backgroundLaunched: (count) =>
      `${countOf(count, 'background agent', 'background agents')} launched`,
    argsRewritten: '(args rewritten by hook)',
    noOutput: '(no output)',
    diffTruncated: 'Diff truncated',
    moreLines: (count) => `+${countOf(count, 'more line', 'more lines')}`,
    outputViewerFailed: "Couldn't load the output viewer.",
    approvalFailed: "Couldn't load this approval.",
    allowOnce: 'Yes, allow this command',
    allowDirectory: 'Yes, and allow this directory for the session',
    deny: 'No, deny this command',
    allowCode: 'Yes, run this code',
    denyCode: "No, don't run this code",
    allowPath: 'Yes, allow this once',
    denyPath: 'No, deny',
    allowCall: 'Yes, allow this call',
    denyCall: 'No, deny this call',
    denyWithFeedback: 'No, and provide feedback to the agent',
    feedbackPlaceholder: 'Tell the agent what to do instead…',
    answered: 'Answered',
    allowedBy: (name) => `${name} approved`,
    allowedWithChangesBy: (name) => `${name} approved with changes`,
    deniedBy: (name) => `${name} denied`,
    allowed: 'Approved',
    allowedWithChanges: 'Approved with changes',
    denied: 'Denied',
    allowedByReviewer: 'Auto-reviewer approved',
    deniedByReviewer: 'Auto-reviewer denied',
    approvalExpired: 'Expired without an answer',
    approvalTimedOut: 'Denied: no answer in time',
    reviewTimedOut: 'Auto-review timed out',
    reviewFailed: 'Auto-review failed',
    writeOwnAnswer: 'Write my own answer…',
    subagent: 'Task',
    tasks: 'Tasks',
    planPending: 'Plan awaiting approval in the terminal',
    approvalPending: 'Waiting for an answer in the terminal',
    approvalOptions: 'Offered choices',
    approvalLabel: 'Waiting for your answer',
    approvalAllowed: 'Allowed',
    approvalDenied: 'Declined',
    approvalRequestExpired: 'This request expired. Ask again to run it.',
    hiddenCharacters: (count) =>
      count === 1
        ? 'A hidden character is marked. It can make this read as something else.'
        : `${count} hidden characters are marked. They can make this read as something else.`,
    hiddenDirection: (codePoint) => `Text direction control ${codePoint}`,
    hiddenInvisible: (codePoint) => `Invisible character ${codePoint}`,
    hiddenControl: (codePoint) => `Control character ${codePoint}`,
    hiddenMark: 'Hidden character',
    hiddenMarks: (count) => `${count} hidden characters`,
    hiddenSpace: (codePoint) => `Look-alike space ${codePoint}`,
    hiddenRun: (count, kind, codePoints, more) => {
      const listed = `${codePoints.join(', ')}${more ? ', \u2026' : ''}`
      return kind === 'direction'
        ? `${count} hidden characters, with a text direction control: ${listed}`
        : kind === 'control'
          ? `${count} hidden characters, with a control character: ${listed}`
          : kind === 'space'
            ? `${count} hidden characters, with a look-alike space: ${listed}`
            : `${count} invisible characters: ${listed}`
    },
    approvalWaitingOn: (name) => `Waiting for ${name} to answer`,
    feedbackLabel: 'Feedback for the agent',
    ownAnswerLabel: 'Your answer',
    typeYourAnswer: 'Type your answer…',
    questionsLabel: 'Questions',
    questionTab: (n) => `Q${n}`,
    answeredCount: (answered, total) => `${answered} of ${total} answered`,
    submitAnswers: 'Submit answers',
    chatAboutThis: 'Chat about this',
    noAnswer: 'No answer',
    noPreview: 'No preview for this option',
    previewOf: (label) => `Preview: ${label}`,
    notesLabel: 'Notes',
    notesPlaceholder: 'Add notes…',
    addNotes: 'Add notes',
    notesOnly: '(notes only)',
    todoPending: 'To do',
    todoInProgress: 'In progress',
    todoCompleted: 'Done',
  },
  tools: defaultToolStrings,
}
