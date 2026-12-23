import type { Meta, StoryObj } from '@storybook/react-vite'
import { useMemo, useState } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { StatusBadge } from '../../components/StatusBadge'
import { EFFORT_LEVELS, type EffortLevel } from '../agent/effort'
import {
  DEFAULT_PERMISSION_MODE,
  NAMED_PERMISSION_MODES,
  type NamedPermissionMode,
} from '../agent/permissions'
import {
  makeComposerPastes,
  makeManyTools,
  makePasteText,
  makeStaticAdapter,
  makeTools,
  pasteIntoComposer,
  StoryChat,
  storyEmojiShortcodes,
} from '../stories/harness'
import type { MessagePaste } from '../types'
import { NoticeCard } from '../ui/Notice'
import EffortPicker from './agent/EffortPicker'
import PermissionPicker from './agent/PermissionPicker'
import ChatInput from './ChatInput'
import { ComposerControls, ComposerUsage, ConnectToolsLink } from './ComposerChrome'
import type { SlashArgumentCompletion } from './SlashMenu'

const meta: Meta = {
  title: 'Chat/Composer',
  component: ChatInput,
  parameters: { layout: 'fullscreen' },
  // Docked at the foot of the panel, the way a thread shows it, so the dock
  // and its fade read against the surface they belong to.
  decorators: [
    (Story) => (
      <div
        style={{
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          background: 'var(--theme-panel-bg)',
        }}
      >
        <Story />
      </div>
    ),
  ],
}

export default meta

const send = (text: string, _ids?: string[], _meta?: unknown, pastes?: MessagePaste[]) =>
  console.info('[send]', text, pastes ?? [])

export const Idle: StoryObj<{ disabled: boolean; placeholder: string }> = {
  args: { disabled: false, placeholder: 'Ask anything' },
  render: (args) => (
    <StoryChat>
      <div>
        <ChatInput
          onSend={send}
          disabled={args.disabled}
          placeholder={args.placeholder}
          conversationId="conv-1"
        />
      </div>
    </StoryChat>
  ),
}

function ToolbarExample() {
  const adapter = useMemo(() => makeStaticAdapter({ attachments: true }), [])
  return (
    <StoryChat adapter={adapter}>
      <div>
        <ChatInput
          onSend={send}
          conversationId="conv-toolbar"
          settingsLeft={<ConnectToolsLink />}
          settingsRight={<ComposerControls />}
        />
      </div>
    </StoryChat>
  )
}

// The box as a thread docks it: attach on the left of its toolbar, the model
// and send on the right, and the surface's own links under it. The play opens
// the attach tray inside the box.
export const Toolbar: StoryObj<{ attachOpen: boolean }> = {
  args: { attachOpen: false },
  render: () => <ToolbarExample />,
  play: async ({ canvasElement, args }) => {
    if (args.attachOpen) {
      canvasElement.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click()
    }
  },
}

// An agent's composer: a notice above, where the turn runs as chips, what the
// agent is doing just above the box, the agent's own setting under it, and a
// hint. The model stays in the box as it does in a chat.
export const AgentComposer: StoryObj<{
  notice: boolean
  hint: string
  mode: NamedPermissionMode
  ceiling: NamedPermissionMode
  listsModes: boolean
  effort: EffortLevel | ''
}> = {
  args: {
    notice: true,
    hint: 'Enter sends, Shift+Enter adds a line',
    mode: DEFAULT_PERMISSION_MODE,
    ceiling: 'auto',
    listsModes: true,
    effort: 'high',
  },
  argTypes: {
    mode: { control: 'select', options: NAMED_PERMISSION_MODES },
    ceiling: {
      control: 'select',
      options: NAMED_PERMISSION_MODES,
      description: "The machine's remoteMaxPermissionMode; the menu stops at it",
    },
    listsModes: {
      control: 'boolean',
      description: 'The machine lists the modes it accepts; off is one that predates auto',
    },
    effort: {
      control: 'select',
      options: ['', ...EFFORT_LEVELS],
      description: "The session's effort; empty is the default level",
    },
  },
  render: (args) => (
    <StoryChat>
      <div>
        <ChatInput
          onSend={send}
          attachments={false}
          requireModel={false}
          conversationId="agent-1"
          notices={
            args.notice && <NoticeCard tone="warning">This folder is not trusted yet.</NoticeCard>
          }
          activity={<span className="text-xs theme-muted-text">Reading files…</span>}
          context={
            <>
              <StatusBadge size="md" dot variant="success">
                build-01
              </StatusBadge>
              <StatusBadge size="md" className="font-mono">
                ~/src/app
              </StatusBadge>
            </>
          }
          settingsLeft={
            <PermissionPicker
              mode={args.mode}
              ceiling={args.ceiling}
              accepted={args.listsModes ? NAMED_PERMISSION_MODES : undefined}
              onPick={() => {}}
            />
          }
          settingsRight={<EffortPicker effort={args.effort} onPick={() => {}} />}
          hint={args.hint || undefined}
        />
      </div>
    </StoryChat>
  ),
}

// Under a read-only ceiling the menu keeps plan, disabled, and says which setting rules it out.
export const AgentComposerReadOnlyCeiling: typeof AgentComposer = {
  ...AgentComposer,
  args: { ...AgentComposer.args, mode: 'read-only', ceiling: 'read-only' },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole('combobox', { name: 'Choose what the agent may do' }),
    )
  },
}

type HostFilesStoryArgs = { accept: string; disabled: boolean }

function HostFilesExample({ accept, disabled }: HostFilesStoryArgs) {
  const [names, setNames] = useState<string[]>([])
  return (
    <StoryChat>
      <div>
        <ChatInput
          onSend={send}
          attachments={false}
          requireModel={false}
          conversationId="agent-files"
          disabled={disabled}
          files={{
            accept: accept || undefined,
            onAdd: (files) => setNames((current) => [...current, ...files.map((f) => f.name)]),
          }}
          notices={names.length > 0 && <NoticeCard>Holding {names.join(', ')}</NoticeCard>}
          settingsRight={<EffortPicker effort="high" onPick={() => {}} />}
        />
      </div>
    </StoryChat>
  )
}

// Files the host takes itself, as an agent's composer does with images it
// saves where the agent runs: the + opens the picker, and a drop on the
// composer or a paste into it hands them over. The host draws what it holds.
// The play pastes one image.
export const HostFiles: StoryObj<HostFilesStoryArgs> = {
  args: { accept: 'image/png,image/jpeg,image/gif,image/webp', disabled: false },
  argTypes: {
    accept: {
      control: 'text',
      description: "The types the picker offers, as a file input's accept",
    },
    disabled: {
      control: 'boolean',
      description: 'The host holds the box: the + and a drop take nothing',
    },
  },
  render: (args) => <HostFilesExample {...args} />,
  play: async ({ canvasElement }) => {
    const textarea = canvasElement.querySelector('textarea')
    if (!textarea || textarea.disabled) {
      return
    }
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File(['x'], 'diagram.png', { type: 'image/png' }))
    textarea.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    )
    await within(canvasElement).findByText('Holding diagram.png')
  },
}

const slashCommands = [
  { name: 'model', description: 'Show or change the current model', argumentHint: '[model-name]' },
  { name: 'recap', description: 'Recap the session in a sentence or two' },
  {
    name: 'review',
    description: 'Review the current changes',
    argumentHint: '[low|medium|high] [focus]',
  },
]

type SlashStoryArgs = { typed: string; loading: boolean }

// The menu lists what matches the text, with what each command takes, and stays
// up once a whole name is typed, so its description can still be read. Enter
// then sends the command, and Tab adds a space for its arguments. The play
// types `typed`.
export const SlashCommands: StoryObj<SlashStoryArgs> = {
  args: { typed: '/re', loading: false },
  argTypes: {
    typed: { control: 'text', description: 'Typed into the composer' },
    loading: { control: 'boolean', description: 'The host is still loading its commands' },
  },
  render: (args) => (
    <StoryChat>
      <div>
        <ChatInput
          onSend={send}
          attachments={false}
          requireModel={false}
          conversationId="conv-slash"
          slash={{
            // A host that loads its list may know a command or two before it arrives.
            commands: args.loading ? slashCommands.slice(0, 1) : slashCommands,
            label: 'Commands',
            loading: args.loading,
          }}
        />
      </div>
    </StoryChat>
  ),
  play: async ({ canvasElement, args }) => {
    await userEvent.type(within(canvasElement).getByRole('textbox'), args.typed)
  },
}

export const SlashCommandTyped: StoryObj<SlashStoryArgs> = {
  ...SlashCommands,
  args: { typed: '/recap', loading: false },
}

// A slash that starts a word after other text lists the commands too, and a pick replaces only
// the name typed after it.
export const SlashCommandAfterText: StoryObj<SlashStoryArgs> = {
  ...SlashCommands,
  args: { typed: 'Before you push, run /re', loading: false },
}

// Past the name, the menu gives way to what the command takes, which stays up
// while its arguments are typed on the first line.
export const SlashCommandArguments: StoryObj<SlashStoryArgs> = {
  ...SlashCommands,
  args: { typed: '/review high ', loading: false },
}

// Until the host's list arrives, the menu shows what it has and says more are coming.
export const SlashCommandsLoading: StoryObj<SlashStoryArgs> = {
  ...SlashCommands,
  args: { typed: '/', loading: true },
}

const reviewLevels = [
  { name: 'low', description: 'Flag blocking issues', advance: true },
  { name: 'medium', description: 'Check for bugs and missing tests', advance: true, current: true },
  { name: 'high', description: 'Trace edge cases across files', advance: true },
]

const reviewFocus = [
  { name: 'performance', description: 'Look for slow paths' },
  { name: 'privacy', description: 'Check how personal data is handled' },
  { name: 'tests', description: 'Find gaps in coverage' },
]

function completeReview(input: string, loading: boolean): SlashArgumentCompletion | undefined {
  const match = /^\/review (?:(low|medium|high) )?(\w*)$/.exec(input)
  if (!match) {
    return undefined
  }
  const [, level, query = ''] = match
  const prefix = level ? `review ${level}` : 'review'
  const options = level ? reviewFocus : reviewLevels
  const matches = loading
    ? []
    : options
        .filter((item) => item.name.startsWith(query.toLowerCase()))
        .map((item) => ({ ...item, name: `${prefix} ${item.name}` }))
  return {
    matches,
    loading,
    accept(key, movedTo) {
      const name = movedTo ?? matches[0]?.name
      if (!name || (key === 'Enter' && !movedTo && !query)) {
        return undefined
      }
      if (key === 'Tab' || !level) {
        return { kind: 'fill', text: `/${name} ` }
      }
      return { kind: 'submit', text: `/${name}` }
    },
  }
}

const logArgumentChange = (command: string | undefined) =>
  console.info('[argument change]', command)

type SlashArgumentStoryArgs = SlashStoryArgs & {
  completeArguments: boolean
  onArgumentChange: boolean
}

export const SlashArgumentChoices: StoryObj<SlashArgumentStoryArgs> = {
  args: { typed: '/review ', loading: false, completeArguments: true, onArgumentChange: true },
  argTypes: {
    typed: { control: 'text', description: 'Typed into the composer' },
    loading: { control: 'boolean', description: 'The host is loading argument choices' },
    completeArguments: { control: 'boolean', description: 'Offer choices for the review command' },
    onArgumentChange: { control: 'boolean', description: 'Log the active command to the console' },
  },
  render: (args) => (
    <StoryChat>
      <div>
        <ChatInput
          onSend={send}
          attachments={false}
          requireModel={false}
          conversationId="conv-slash-arguments"
          slash={{
            commands: slashCommands,
            label: 'Commands',
            ...(args.completeArguments && {
              completeArguments: (input) => completeReview(input, args.loading),
            }),
            ...(args.onArgumentChange && { onArgumentChange: logArgumentChange }),
          }}
        />
      </div>
    </StoryChat>
  ),
  play: async ({ canvasElement, args }) => {
    const box = within(canvasElement).getByRole('textbox')
    await userEvent.clear(box)
    await userEvent.type(box, args.typed)
  },
}

export const SlashArgumentChoicesLoading: typeof SlashArgumentChoices = {
  ...SlashArgumentChoices,
  args: { ...SlashArgumentChoices.args, loading: true },
}

export const SlashArgumentFocus: typeof SlashArgumentChoices = {
  ...SlashArgumentChoices,
  args: { ...SlashArgumentChoices.args, typed: '/review high p' },
}

// Two characters into a `:shortcode`, the emoji that match it are listed above the box,
// those whose names start with it first. Enter or Tab puts the highlighted one in place of
// the shortcode, and Escape closes the list until the shortcode changes. The names and
// emoji come from the host's `emojiShortcodes`; without them the box offers none. The play
// types `typed`.
export const EmojiShortcodes: StoryObj<{ typed: string; table: boolean }> = {
  args: { typed: 'Ship it :ro', table: true },
  argTypes: {
    typed: { control: 'text', description: 'Typed into the composer' },
    table: { control: 'boolean', description: 'The host gives an emoji table' },
  },
  render: ({ table }) => (
    <StoryChat config={table ? { emojiShortcodes: storyEmojiShortcodes } : {}}>
      <div>
        <ChatInput
          onSend={send}
          attachments={false}
          requireModel={false}
          conversationId="conv-emoji"
        />
      </div>
    </StoryChat>
  ),
  play: async ({ canvasElement, args }) => {
    await userEvent.type(within(canvasElement).getByRole('textbox'), args.typed)
  },
}

// A host that gives no emoji table: a `:shortcode` stays as typed.
export const EmojiShortcodesWithoutTable: StoryObj<{ typed: string; table: boolean }> = {
  ...EmojiShortcodes,
  args: { typed: 'Ship it :rocket:', table: false },
}

type ShellStoryArgs = { typed: string; shell: boolean; toolbar: boolean }

// A target that runs a `!` line as a shell command, as a terminal's shell mode
// does: a `!` typed first becomes the box's magenta prompt, the box takes the
// shell's edge and a monospace face, and the hint line says what Enter does.
// Backspace at the command's start, or Escape on an empty one, leaves it, and ↑
// from a bare `!` walks only shell commands. The play types `typed`.
export const ShellMode: StoryObj<ShellStoryArgs> = {
  args: { typed: '!git log --oneline -5', shell: true, toolbar: true },
  argTypes: {
    typed: { control: 'text', description: 'Typed into the composer' },
    shell: { control: 'boolean', description: 'The host runs a `!` line as a shell command' },
    toolbar: { control: 'boolean', description: 'The host puts controls of its own in the box' },
  },
  render: (args) => (
    <StoryChat>
      <div>
        <ChatInput
          key={`${args.shell}${args.toolbar}`}
          onSend={send}
          attachments={false}
          requireModel={false}
          conversationId="conv-shell"
          history={{ name: 'story-shell' }}
          shell={args.shell}
          settingsRight={args.toolbar ? <EffortPicker effort="high" onPick={() => {}} /> : null}
        />
      </div>
    </StoryChat>
  ),
  play: async ({ canvasElement, args }) => {
    const box = within(canvasElement).getByRole('textbox')
    // Clearing a command keeps shell mode; Escape on the empty command leaves it.
    await userEvent.clear(box)
    await userEvent.keyboard('{Escape}')
    await userEvent.type(box, args.typed)
  },
}

type SharedProvidersStoryArgs = {
  pickerOpen: boolean
  listProviders: boolean
  unreachable: boolean
}

function SharedProvidersExample(args: SharedProvidersStoryArgs) {
  const adapter = useMemo(
    () =>
      makeStaticAdapter({
        providers: [
          { id: 'p-1', name: 'gateway', user: 'alice', cspKind: 'openai', status: 'active' },
          { id: 'p-2', name: 'gateway', user: 'bob', cspKind: 'openai', status: 'active' },
          { id: 'p-3', name: 'shared-pool', user: 'org', cspKind: 'other', status: 'active' },
        ],
        listProviders: args.listProviders,
        unreachableSessions: args.unreachable
          ? [
              { name: 'gpu-box', owner: 'alice' },
              { name: 'build-01', owner: 'alice' },
            ]
          : [],
        allocations: [
          { name: 'research', total: 500, used: 123.4 },
          { name: 'teaching', total: 100 },
        ],
      }),
    [args.unreachable, args.listProviders],
  )
  return (
    <StoryChat adapter={adapter}>
      <div>
        <ChatInput
          onSend={send}
          conversationId="conv-shared-providers"
          settingsRight={<ComposerControls targetSession="alice:gpu-box" />}
        />
      </div>
    </StoryChat>
  )
}

// Alice's own provider and one Bob shared with her carry the same name; the
// picker names Bob as the owner of his. The organization's provider has no
// owner to name, and picking its model shows the allocation it bills. An
// adapter that lists models only gets the same labels from each model's
// owner. Sessions that did not answer head the list with their status. The
// play opens the picker.
export const SharedProviders: StoryObj<SharedProvidersStoryArgs> = {
  args: { pickerOpen: true, listProviders: true, unreachable: true },
  argTypes: {
    listProviders: {
      control: 'boolean',
      description: 'Adapter lists providers; off reads owners from the models',
    },
    unreachable: { control: 'boolean', description: 'Two sessions are not responding' },
  },
  render: (args) => (
    <SharedProvidersExample {...args} key={`${args.listProviders}${args.unreachable}`} />
  ),
  play: async ({ canvasElement, args }) => {
    if (!args.pickerOpen) {
      return
    }
    // The models load after mount; the trigger stays disabled until they do.
    const trigger = await within(canvasElement).findByRole('combobox', { name: 'Model' })
    await waitFor(() => expect(trigger).toBeEnabled())
    await userEvent.click(trigger)
  },
}

function AllocationsExample() {
  const adapter = useMemo(
    () =>
      makeStaticAdapter({
        providers: [
          { id: 'p-3', name: 'shared-pool', user: 'org', cspKind: 'other', status: 'active' },
        ],
        allocations: [
          {
            name: 'archive',
            total: 200,
            used: 200,
            description: 'Budget spent · 200.00 / 200.00 USD',
            disabled: true,
          },
          { name: 'research', total: 500, used: 123.4, description: '123.40 / 500.00 USD' },
          { name: 'research-gpu', total: 900, used: 610, description: '610.00 / 900.00 USD' },
          { name: 'teaching', total: 100, description: '0.00 / 100.00 USD' },
        ],
      }),
    [],
  )
  return (
    <StoryChat adapter={adapter}>
      <div>
        <ChatInput
          onSend={send}
          conversationId="conv-allocations"
          settingsRight={<ComposerControls />}
        />
      </div>
    </StoryChat>
  )
}

// An organization model bills an allocation, and the picker searches them by
// name. The play opens the picker and types `search` into it.
export const Allocations: StoryObj<{ pickerOpen: boolean; search: string }> = {
  args: { pickerOpen: true, search: '' },
  argTypes: {
    search: { control: 'text', description: 'Typed into the open picker' },
  },
  render: () => <AllocationsExample />,
  play: async ({ canvasElement, args }) => {
    if (!args.pickerOpen) {
      return
    }
    const trigger = await within(canvasElement).findByRole('combobox', { name: /^Allocation/ })
    await waitFor(() => expect(trigger).toHaveTextContent('research'))
    await userEvent.click(trigger)
    if (args.search) {
      await userEvent.type(await screen.findByPlaceholderText('Search allocations…'), args.search)
    }
  },
}

type ToolsMenuStoryArgs = {
  menuOpen: boolean
  listsTools: boolean
  manyTools: boolean
  attachments: boolean
  connectTools: boolean
}

function ToolsMenuExample(args: ToolsMenuStoryArgs) {
  const adapter = useMemo(
    () =>
      makeStaticAdapter({
        attachments: args.attachments,
        ...(args.listsTools ? { tools: args.manyTools ? makeManyTools() : makeTools() } : {}),
      }),
    [args.listsTools, args.attachments, args.manyTools],
  )
  const config = useMemo(
    () => (args.connectTools ? { extraLinks: { connectTools: '#connect-tools' } } : {}),
    [args.connectTools],
  )
  return (
    <StoryChat adapter={adapter} config={config}>
      <div>
        <ChatInput onSend={send} conversationId="conv-tools" settingsLeft={<ConnectToolsLink />} />
      </div>
    </StoryChat>
  )
}

// The composer's + once the adapter lists tools of its own: Add files, and
// Tools, whose submenu switches each tool for the requests that follow, with
// the link to connect more at its foot. Past six tools, Tools opens a modal
// that searches them. Without tools the + opens the attachments panel directly
// and the link sits under the composer. The play opens the menu.
export const ToolsMenu: StoryObj<ToolsMenuStoryArgs> = {
  args: {
    menuOpen: true,
    listsTools: true,
    manyTools: false,
    attachments: true,
    connectTools: true,
  },
  argTypes: {
    listsTools: { control: 'boolean', description: 'The adapter lists tools of its own' },
    manyTools: { control: 'boolean', description: 'More tools than the menu holds' },
    attachments: { control: 'boolean', description: 'The adapter stores attachments' },
    connectTools: { control: 'boolean', description: 'Host sets extraLinks.connectTools' },
  },
  render: (args) => (
    <ToolsMenuExample
      {...args}
      key={`${args.listsTools}${args.manyTools}${args.attachments}${args.connectTools}`}
    />
  ),
  play: async ({ canvasElement, args }) => {
    if (!args.menuOpen || !args.listsTools) {
      return
    }
    // The tools load after mount; the + opens the menu once they do.
    const trigger = await within(canvasElement).findByRole('button', {
      name: args.attachments ? /^Add files and tools/ : /^Tools/,
    })
    await userEvent.click(trigger)
  },
}

const openToolsDialog = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: /^Tools/ }))
  return screen.findByRole('dialog', { name: 'Tools' })
}

export const ToolsDialog: StoryObj<ToolsMenuStoryArgs> = {
  ...ToolsMenu,
  args: { ...ToolsMenu.args, manyTools: true, attachments: false },
  play: async ({ canvasElement }) => {
    const dialog = await openToolsDialog(canvasElement)
    await waitFor(() => expect(within(dialog).getByRole('searchbox')).toHaveFocus())
  },
}

export const ToolsDialogApprovals: StoryObj<ToolsMenuStoryArgs> = {
  ...ToolsDialog,
  play: async ({ canvasElement }) => {
    const dialog = await openToolsDialog(canvasElement)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Asks first' }))
    await expect(within(dialog).getAllByRole('switch')).toHaveLength(
      makeManyTools().filter((tool) => tool.asksFirst).length,
    )
  },
}

export const ToolsDialogLookups: StoryObj<ToolsMenuStoryArgs> = {
  ...ToolsDialog,
  play: async ({ canvasElement }) => {
    const dialog = await openToolsDialog(canvasElement)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lookups' }))
    await expect(within(dialog).getAllByRole('switch')).toHaveLength(
      makeManyTools().filter((tool) => !tool.asksFirst).length,
    )
  },
}

export const ToolsDialogEmpty: StoryObj<ToolsMenuStoryArgs> = {
  ...ToolsDialog,
  play: async ({ canvasElement }) => {
    const dialog = await openToolsDialog(canvasElement)
    await userEvent.type(within(dialog).getByRole('searchbox'), 'no-such-tool')
    await expect(within(dialog).getByText('No tools match')).toBeVisible()
  },
}

// A phone-width composer with a host's usage meter: the meter gives way, the
// model name truncates, and send stays inside the box.
export const NarrowToolbar: StoryObj<{ width: number; usage: boolean }> = {
  args: { width: 360, usage: true },
  argTypes: {
    width: { control: { type: 'range', min: 280, max: 900, step: 10 } },
    usage: { control: 'boolean', description: 'Host supplies a usage meter' },
  },
  render: (args) => (
    <StoryChat adapter={makeStaticAdapter({ attachments: true })}>
      <div style={{ width: args.width, margin: '0 auto' }}>
        <ChatInput
          onSend={send}
          conversationId="conv-narrow"
          settingsRight={
            <>
              {args.usage && (
                <ComposerUsage>
                  <span style={{ whiteSpace: 'nowrap', fontSize: 10 }}>
                    1-day limit 34.2% used · 30-day limit 36.8% used
                  </span>
                </ComposerUsage>
              )}
              <ComposerControls />
            </>
          }
        />
      </div>
    </StoryChat>
  ),
}

type LargePastesStoryArgs = { inlineMaxBytes: number; uploadMs: number }

function LargePastesExample(args: LargePastesStoryArgs) {
  const { inlineMaxBytes, uploadMs } = args
  const pastes = useMemo(
    () =>
      makeComposerPastes({
        inlineMaxBytes,
        uploadMs,
        outcomes: ['saved', 'saving', 'refused'],
      }),
    [uploadMs, inlineMaxBytes],
  )
  return (
    <StoryChat>
      <div>
        <ChatInput onSend={send} conversationId="conv-pastes" pastes={pastes} />
      </div>
    </StoryChat>
  )
}

// Text over inlineMaxBytes becomes a card. The play pastes three logs: the
// host saves the first, is still saving the second and refuses the third.
// Pastes of your own are saved.
export const LargePastes: StoryObj<LargePastesStoryArgs> = {
  args: { inlineMaxBytes: 4_000, uploadMs: 600 },
  argTypes: {
    inlineMaxBytes: { control: { type: 'range', min: 1_000, max: 64_000, step: 1_000 } },
    uploadMs: { control: { type: 'range', min: 0, max: 5_000, step: 100 } },
  },
  render: (args) => <LargePastesExample {...args} />,
  play: async ({ canvasElement }) => {
    for (const lines of [412, 1_280, 96]) {
      pasteIntoComposer(canvasElement, makePasteText(lines))
    }
  },
}

type FailedSendStoryArgs = { answerMs: number }

function FailedSendExample({ answerMs }: FailedSendStoryArgs) {
  const [failed, setFailed] = useState(false)
  const onSend = async () => {
    setFailed(false)
    await new Promise((resolve) => setTimeout(resolve, answerMs))
    setFailed(true)
    return false
  }
  return (
    <StoryChat>
      <div>
        <ChatInput
          onSend={onSend}
          conversationId="conv-failed-send"
          notices={
            failed ? <NoticeCard tone="danger">The message could not be sent.</NoticeCard> : null
          }
        />
      </div>
    </StoryChat>
  )
}

// The host answers false, so what left the box comes back under its error,
// ready to edit and send again. The play sends a message.
export const FailedSend: StoryObj<FailedSendStoryArgs> = {
  args: { answerMs: 300 },
  argTypes: {
    answerMs: {
      control: { type: 'range', min: 0, max: 3_000, step: 100 },
      description: 'How long the host takes to answer false',
    },
  },
  render: (args) => <FailedSendExample {...args} />,
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByPlaceholderText('Ask anything')
    await userEvent.clear(box)
    await userEvent.type(box, "I'm sure this one goes through{Enter}")
    await waitFor(() => expect(box).toHaveValue("I'm sure this one goes through"))
  },
}

type HistoryStoryArgs = { steps: number; seeded: boolean }

const historySeed = ['Open the deploy log', 'Find the failing step']

function HistoryExample({ seeded }: Pick<HistoryStoryArgs, 'seeded'>) {
  const history = useMemo(() => {
    window.sessionStorage.removeItem('aiChatHistory:story-history')
    return { name: 'story-history', seed: seeded ? historySeed : undefined }
  }, [seeded])
  return (
    <StoryChat>
      <div>
        <ChatInput onSend={send} conversationId="conv-history" history={history} />
      </div>
    </StoryChat>
  )
}

// ↑ in the empty box recalls what was sent, newest first, and ↓ walks back to
// the empty box. The play sends three messages, then steps back through them,
// and on into the seed of a reopened conversation when there is one.
export const History: StoryObj<HistoryStoryArgs> = {
  args: { steps: 2, seeded: false },
  argTypes: {
    steps: {
      control: { type: 'range', min: 1, max: 5, step: 1 },
      description: 'How many times the play presses ↑',
    },
    seeded: {
      control: 'boolean',
      description: 'Seeds the history with what a reopened conversation already holds',
    },
  },
  render: (args) => <HistoryExample seeded={args.seeded} />,
  play: async ({ canvasElement, args }) => {
    const box = within(canvasElement).getByPlaceholderText('Ask anything')
    for (const message of ['Summarize the logs', 'Now the errors only', 'Group them by host']) {
      await userEvent.type(box, `${message}{Enter}`)
    }
    await userEvent.keyboard('{ArrowUp}'.repeat(args.steps))
  },
}
