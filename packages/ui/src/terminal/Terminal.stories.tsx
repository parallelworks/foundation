import type { Meta, StoryObj } from '@storybook/react-vite'
import { useMemo, useState } from 'react'
import { fakeShell } from '../test/terminal'
import { Terminal, type TerminalProps } from './Terminal'

type StoryArgs = Omit<TerminalProps, 'connection'> & {
  /** The pretend shell has already ended with this code; empty for one still running. */
  ended?: number | null | undefined
}

/** A terminal over a pretend shell. Reconnect starts a fresh one. */
function TerminalStory({ ended, ...props }: StoryArgs) {
  const [session, setSession] = useState(0)
  const connection = useMemo(
    () => fakeShell(session === 0 ? { ended } : { banner: 'Connected again.' }),
    [session, ended],
  )
  return (
    <div style={{ display: 'flex', width: 720, height: 360 }}>
      <Terminal
        {...props}
        connection={connection}
        onReconnect={props.onReconnect ? () => setSession((n) => n + 1) : undefined}
      />
    </div>
  )
}

const meta: Meta<StoryArgs> = {
  title: 'UI/Terminal',
  component: TerminalStory,
  args: {
    fontSize: 14,
    webgl: true,
    connecting: false,
  },
  argTypes: {
    colorScheme: {
      control: 'inline-radio',
      options: [undefined, 'light', 'dark'],
      description:
        'Draws the terminal in this scheme where the theme is written for both modes; it follows the page without one.',
    },
    fontSize: { control: { type: 'number', min: 8, max: 48 } },
    webgl: { control: 'boolean' },
    connecting: { control: 'boolean' },
    connectingText: { control: 'text' },
    closedText: { control: 'text' },
    copyOnSelect: { control: 'boolean' },
    autoFocus: { control: 'boolean' },
  },
}
export default meta

type Story = StoryObj<StoryArgs>

/** A running shell. Type `colors` for the palette, `exit` to end it. */
export const Shell: Story = {
  args: { autoFocus: true, onReconnect: () => {} },
}

/** Before the shell answers. */
export const Connecting: Story = {
  args: { connecting: true },
}

/** The shell exited on its own, with a code, and Reconnect starts another. */
export const Exited: Story = {
  args: { ended: 0, onReconnect: () => {} },
}

/** The connection dropped: no exit code, and the host's own words. */
export const Dropped: Story = {
  args: {
    ended: null,
    closedText: 'The connection to the host was lost.',
    onReconnect: () => {},
  },
}

/** On a light page: the colors follow the page's scheme. Type `colors` for the palette. */
export const Light: Story = {
  args: { autoFocus: true },
  globals: { mode: 'light' },
}

/** On a dark page. */
export const Dark: Story = {
  args: { autoFocus: true },
  globals: { mode: 'dark' },
}
