import { type KeyboardEvent, useEffect, useId, useState } from 'react'
import { panelClassName } from '../../components/floating'
import { ListboxOption, ListboxPanel, useListboxNavigation } from '../../components/Listbox'
import { Loader } from '../../components/Loader'
import { cx } from '../../cx'
import { useChatConfig } from '../core/config'
import { replaceTyped } from './typedWord'

export interface SlashCommandOption {
  name: string
  description?: string | undefined
  /** What the command takes after its name, such as `[condition|pause|resume]`: shown beside
   *  the name in the menu, and above the box while its arguments are typed. */
  argumentHint?: string | undefined
}

export interface SlashArgumentCompletion {
  /** Names include the command and its arguments, without the slash. */
  matches: readonly (SlashCommandOption & { current?: boolean; advance?: boolean })[]
  loading: boolean
  /** Tab uses the highlighted option, a click the clicked one. Enter supplies a name only
   *  after keyboard navigation. Return undefined to leave the key to the composer. */
  accept: (
    key: 'Tab' | 'Enter',
    movedTo?: string,
  ) => { kind: 'fill' | 'submit'; text: string } | undefined
}

export interface SlashMenuConfig {
  /** Called with the whole single-line draft while typing arguments at its end. */
  completeArguments?: (input: string) => SlashArgumentCompletion | undefined
  /** The listed command being edited at the end of the draft, even when its arguments are complete. */
  onArgumentChange?: (command: string | undefined) => void
  commands: SlashCommandOption[]
  /** Names the listbox for assistive tech. */
  label: string
  /** Called when a command name starts being typed, so a host can load the list lazily. */
  onOpen?: (() => void) | undefined
  /** The host is still loading the list: the menu opens on the slash and says more are coming,
   *  rather than showing the commands it has so far as all there are. */
  loading?: boolean | undefined
}

const MAX_SHOWN = 8
// A name still being typed: the slash and nothing past the command name.
const TYPING_NAME = /^\/([\w:-]*)$/

export function slashMatches(input: string, commands: SlashCommandOption[]): SlashCommandOption[] {
  const typed = TYPING_NAME.exec(input)
  if (!typed) {
    return []
  }
  const query = (typed[1] ?? '').toLowerCase()
  return commands.filter((c) => c.name.toLowerCase().startsWith(query)).slice(0, MAX_SHOWN)
}

// A name being typed at the start of a word.
const TYPING_COMMAND = /(?:^|\s)(\/[\w:-]*)$/

/** The `/name` that ends at `caret`. A caret inside a word reads as editing it, not typing it,
 *  so it offers nothing. */
function typingCommand(text: string, caret: number): { typed: string; start: number } | null {
  if (/\S/.test(text.charAt(caret))) {
    return null
  }
  const typed = TYPING_COMMAND.exec(text.slice(0, caret))?.[1]
  return typed === undefined ? null : { typed, start: caret - typed.length }
}

// A whole name, then its arguments on the same line.
const TYPING_ARGUMENTS = /^\/([\w:-]+)[ \t][^\n]*$/

/** The command whose arguments are being typed, when it says what it takes. */
function slashArgumentsFor(
  input: string,
  commands: SlashCommandOption[],
): SlashCommandOption | undefined {
  const name = TYPING_ARGUMENTS.exec(input)?.[1]
  return commands.find((c) => c.name === name && c.argumentHint)
}

/** The palette for the `/name` typed before the caret, its open state and keys; the caller owns
 *  the input. `caret` is null while text is selected.
 *  Base UI's Autocomplete drives a single-line input, and its arrow keys would take the caret
 *  from a multi-line composer, so the textarea stays a textbox that points at the list:
 *  spread `inputProps` on it. */
export function useSlashMenu(
  input: string,
  caret: number | null,
  config: SlashMenuConfig | undefined,
  insert: (text: string, caret: number) => void,
  submit: (text: string) => void,
) {
  const [dismissed, setDismissed] = useState(false)
  const [movedTo, setMovedTo] = useState<string>()
  const argument =
    (config?.completeArguments || config?.onArgumentChange) && caret === input.length
      ? TYPING_ARGUMENTS.exec(input)?.[1]
      : undefined
  const offered = argument && config?.commands.some((command) => command.name === argument)
  const completion = offered ? config?.completeArguments?.(input) : undefined
  const typing = config && !completion && caret !== null ? typingCommand(input, caret) : null
  const query = typing?.typed ?? (argument ? input : null)
  const [shownQuery, setShownQuery] = useState(query)
  const matches: SlashArgumentCompletion['matches'] =
    completion?.matches ?? (config && typing ? slashMatches(typing.typed, config.commands) : [])
  const exact = matches.length === 1 && `/${matches[0]?.name}` === typing?.typed
  // After other text a slash may start a path, so only a name some loaded command starts with
  // opens the menu there.
  const loading =
    completion?.loading ??
    (!!config?.loading && !!typing && (typing.start === 0 || matches.length > 0))
  const open = (matches.length > 0 || loading) && !dismissed
  const typingCommandLine = !!typing || !!argument
  const onOpen = config?.onOpen
  const onArgumentChange = config?.onArgumentChange
  const activeCommand = offered && !dismissed ? argument : undefined

  useEffect(() => {
    if (typingCommandLine) {
      onOpen?.()
    }
  }, [typingCommandLine, onOpen])

  useEffect(() => {
    if (!activeCommand || !onArgumentChange) {
      return
    }
    onArgumentChange(activeCommand)
    return () => onArgumentChange(undefined)
  }, [activeCommand, onArgumentChange])

  const accept = (key: 'Tab' | 'Enter', name?: string) => {
    const action = completion?.accept(key, name)
    if (!action) {
      return false
    }
    if (action.kind === 'fill') {
      insert(action.text, action.text.length)
    } else {
      submit(action.text)
    }
    return true
  }
  const choose = (name: string) => {
    if (completion) {
      accept('Tab', name)
    } else if (typing && caret !== null) {
      const next = replaceTyped(input, typing.start, caret, `/${name}`)
      insert(next.text, next.caret)
      // A pick in the middle of text leaves the caret after the whole name, which would list it
      // again.
      setShownQuery(`/${name}`)
      setDismissed(true)
    }
  }
  const list = useListboxNavigation({
    items: matches,
    open,
    onChoose: (command) => choose(command.name),
    onNavigate: (command) => setMovedTo(command.name),
    onDismiss: () => setDismissed(true),
  })

  // A new query starts from the top, and typing reopens a dismissed menu.
  if (query !== shownQuery) {
    setShownQuery(query)
    list.setActive(0)
    setDismissed(false)
    setMovedTo(undefined)
  } else if (movedTo !== undefined && movedTo !== matches[list.active]?.name) {
    setMovedTo(undefined)
  }

  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!completion) {
      return !(exact && e.key === 'Enter') && list.handleKey(e)
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      if (!open || e.nativeEvent.isComposing || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) {
        return false
      }
      if (!accept(e.key, e.key === 'Tab' ? matches[list.active]?.name : movedTo)) {
        return false
      }
      e.preventDefault()
      return true
    }
    return list.handleKey(e)
  }

  // Both sit above the box, so the hint gives way to the menu.
  const takingArguments = config && !open ? slashArgumentsFor(input, config.commands) : undefined
  const hintId = useId()

  return {
    open,
    matches,
    loading,
    active: list.active,
    choose,
    handleKey,
    listId: list.listId,
    inputProps: { ...list.hostProps, 'aria-describedby': takingArguments ? hintId : undefined },
    list,
    /** The command whose arguments are being typed, and the id of its hint. */
    argumentHint: takingArguments ? { command: takingArguments, id: hintId } : undefined,
  }
}

function CommandLabel({ command }: { command: SlashCommandOption }) {
  return (
    <span className="font-mono">
      /{command.name}
      {command.argumentHint && (
        <span className="text-(--theme-muted-text-color)"> {command.argumentHint}</span>
      )}
    </span>
  )
}

export function SlashMenu({
  label,
  menu,
  onChoose,
}: {
  label: string
  menu: ReturnType<typeof useSlashMenu>
  onChoose: (name: string) => void
}) {
  const { loadingCommands } = useChatConfig().strings.input
  const loading = menu.loading && (
    <span role="status" className="flex items-center gap-2">
      <Loader inline decorative size={14} color="var(--theme-muted-text-color)" />
      {loadingCommands}
    </span>
  )
  return (
    <div data-testid="slash-menu" className="absolute bottom-full left-0 right-0 z-20 mb-2">
      <ListboxPanel
        listProps={menu.list.listProps}
        aria-label={label}
        footer={menu.matches.length > 0 && loading}
        empty={loading}
      >
        {menu.matches.map((c, i) => {
          const option = menu.list.optionProps(i)
          return (
            <ListboxOption
              key={c.name}
              option={{ ...option, onClick: () => onChoose(c.name) }}
              inline
              checked={c.current}
              submenu={c.advance}
              label={<CommandLabel command={c} />}
              description={c.description}
            />
          )
        })}
      </ListboxPanel>
    </div>
  )
}

/** What the command being typed takes, where its menu stood; the box keeps every key. */
export function SlashArgumentHint({ hint }: { hint: { command: SlashCommandOption; id: string } }) {
  return (
    <div
      data-testid="slash-argument-hint"
      id={hint.id}
      className="absolute bottom-full left-0 right-0 z-20 mb-2"
    >
      {/* A menu row's inset, so the hint takes the place of the row it follows. Unlike a row it
        wraps, since what the command takes is the point, and the description gives way first. */}
      <div
        className={cx(
          'flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2.5',
          panelClassName,
        )}
      >
        <span className="min-w-0 break-words">
          <CommandLabel command={hint.command} />
        </span>
        {hint.command.description && (
          <span className="min-w-0 truncate text-xs text-(--theme-muted-text-color)">
            {hint.command.description}
          </span>
        )}
      </div>
    </div>
  )
}
