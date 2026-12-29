function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '')
    .replace(/ /g, '-')
}

/** The heading under `root` that a link's `fragment` names, as repository hosts name them: its words
 *  joined by dashes, with -1, -2 and so on after a name an earlier heading has. */
export function findHeading(root: ParentNode, fragment: string): HTMLElement | undefined {
  const used = new Set<string>()
  for (const heading of root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')) {
    const base = headingSlug(heading.textContent ?? '')
    let slug = base
    for (let n = 1; used.has(slug); n++) {
      slug = `${base}-${n}`
    }
    if (slug === fragment) {
      return heading
    }
    used.add(slug)
  }
  return undefined
}
