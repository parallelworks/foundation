// @vitest-environment jsdom
// The highlighter loads with the first code block drawn, never with the renderer.
import '@testing-library/jest-dom/vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import Markdown, { preloadMarkdown } from './Markdown'

const loaded = vi.hoisted(() => new Set<string>())
vi.mock('shiki', async (importOriginal) => {
  loaded.add('shiki')
  return importOriginal()
})
vi.mock('shiki/engine/javascript', async (importOriginal) => {
  loaded.add('shiki/engine/javascript')
  return importOriginal()
})

// The renderer loads lazily; loading it up front keeps a busy test run within its timeout.
beforeAll(() => preloadMarkdown(), 60_000)

afterEach(cleanup)

const PROSE = [
  '# A reply',
  '',
  'Some **prose**, a [link](https://example.com), `inline code` and a list:',
  '',
  '- one',
  '- two',
  '',
  '| Step | Time |',
  '|---|---|',
  '| build | 1 s |',
].join('\n')

describe('Markdown and the highlighter', () => {
  it('draws markdown without code, finished or streaming, without loading the highlighter', async () => {
    const finished = render(<Markdown>{PROSE}</Markdown>)
    await waitFor(() => expect(finished.container.querySelector('table')).not.toBeNull())
    const streaming = render(<Markdown isStreaming>{PROSE.slice(0, 60)}</Markdown>)
    streaming.rerender(<Markdown isStreaming>{PROSE}</Markdown>)
    streaming.rerender(<Markdown isStreaming={false}>{PROSE}</Markdown>)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect([...loaded]).toEqual([])
  })

  // Shiki and the grammar load cold here, which a busy test run can take seconds over.
  it('loads it with the first code block, and colors the block', async () => {
    const { container } = render(<Markdown>{'```go\nx := 1\n```'}</Markdown>)
    await waitFor(
      () => expect(container.querySelector('code span[style*="--theme-code-"]')).not.toBeNull(),
      { timeout: 30_000 },
    )
    expect(loaded).toContain('shiki')
  }, 60_000)
})
