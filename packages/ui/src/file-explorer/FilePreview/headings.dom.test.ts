// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { findHeading } from './headings'

function page(html: string) {
  const root = document.createElement('div')
  root.innerHTML = html
  return root
}

describe('findHeading', () => {
  it('names headings as repository hosts do', () => {
    const root = page('<h1>What’s new?</h1><h2>Build &amp; test</h2><h3>Größe_1</h3>')
    expect(findHeading(root, 'whats-new')?.tagName).toBe('H1')
    expect(findHeading(root, 'build--test')?.tagName).toBe('H2')
    expect(findHeading(root, 'größe_1')?.tagName).toBe('H3')
    expect(findHeading(root, 'missing')).toBeUndefined()
  })

  it('numbers headings of one name, past a heading that already has the number', () => {
    const root = page('<h2>Setup</h2><h3>Setup-1</h3><h4>Setup</h4>')
    expect(findHeading(root, 'setup')?.tagName).toBe('H2')
    expect(findHeading(root, 'setup-1')?.tagName).toBe('H3')
    expect(findHeading(root, 'setup-2')?.tagName).toBe('H4')
  })
})
