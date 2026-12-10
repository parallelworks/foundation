import { cx } from '../cx'
import type { CodeToken } from './codeHighlight'

export interface CodeLineProps {
  text: string
  /** The line's highlighting, or null to show it plain. */
  tokens: CodeToken[] | null
  numbered: boolean
  wrap: boolean
}

/** One line of a CodeBlock. */
export function CodeLine({ text, tokens, numbered, wrap }: CodeLineProps) {
  return (
    <span
      className={cx(
        'flex min-h-[1lh] items-baseline',
        numbered &&
          'before:mr-4 before:w-(--code-gutter) before:shrink-0 before:text-right before:font-mono before:text-[0.8125rem] before:text-(--theme-muted-text-color)/60 before:content-[counter(line)] before:[counter-increment:line]',
      )}
    >
      {/* The text fills the row and holds the block's right padding: a press anywhere past the
          end of a line then lands at that end, where in the row's own space it lands at the
          start, before the number. */}
      <span
        className={cx(
          'min-w-0 grow pr-4',
          wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
        )}
      >
        {tokens
          ? tokens.map(({ content, ...style }, j) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: tokens are positional
                key={j}
                style={Object.keys(style).length > 0 ? style : undefined}
              >
                {content}
              </span>
            ))
          : text}
      </span>
    </span>
  )
}
