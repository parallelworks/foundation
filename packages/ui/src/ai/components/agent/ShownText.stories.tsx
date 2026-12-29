import type { Meta, StoryObj } from '@storybook/react-vite'
import { cx } from '../../../cx'
import { sanitizeLabel } from '../../agent/toolfmt'
import { MarkedText, ShownText } from './ShownText'

const meta: Meta = {
  title: 'Chat/Shown text',
  component: ShownText,
}

export default meta

const char = (...points: number[]) => String.fromCodePoint(...points)

type ShownArgs = {
  text: string
  multiline: boolean
  strict: boolean
  runOrder: boolean
  marked: boolean
}

// A command a model could write: a right-to-left override reverses a word, a zero-width space splits
// another, a run of tag characters spells text no one sees, a lone carriage return hides a second
// command, a no-break space joins two arguments, and Hebrew words stay readable when the run order is
// forced.
export const Command: StoryObj<ShownArgs> = {
  args: {
    text: `echo ${char(0x202e)}olleh${char(0x202c)} wor${char(0x200b)}ld ${char(0xe0041, 0xe0042, 0xe0043)} -m "אבג דהו" a${char(0xa0)}b\rrm -rf ~`,
    multiline: true,
    strict: true,
    runOrder: true,
    marked: false,
  },
  render: ({ text, ...options }) => (
    // Drawn in run order only with runOrder, as an approval draws a command, so the story never shows a
    // right-to-left word the component wouldn't.
    <pre
      dir={options.runOrder ? 'ltr' : undefined}
      className={cx(
        'rounded-md bg-(--theme-muted-panel-bg) p-2 font-mono text-xs whitespace-pre-wrap',
        options.runOrder && '[unicode-bidi:bidi-override]',
      )}
    >
      <ShownText text={text} {...options} />
    </pre>
  ),
}

// Text a row already ran through the sanitizer: only where each hidden character was is known, so the
// marks are named generically.
export const Marked: StoryObj<{ text: string }> = {
  args: { text: sanitizeLabel(`Bash(echo ${char(0x202e)}olleh${char(0x202c, 0x200b)})`) },
  render: ({ text }) => (
    <div className="font-mono text-[13px]">
      <MarkedText text={text} />
    </div>
  ),
}
