/*!
 * Logos from Simple Icons (https://simpleicons.org), CC0 1.0, except Debian's:
 * the Debian Open Use Logo, Copyright (c) 1999 Software in the Public Interest,
 * Inc., CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/).
 *
 * The Amazon, Edge, LinkedIn, OpenAI, Slack and Windows logos are from
 * Bootstrap Icons (https://icons.getbootstrap.com), MIT License,
 * Copyright (c) 2019-2024 The Bootstrap Authors. Permission is hereby granted,
 * free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software
 * without restriction, including without limitation the rights to use, copy,
 * modify, merge, publish, distribute, sublicense, and/or sell copies of the
 * Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions: The above copyright notice and this
 * permission notice shall be included in all copies or substantial portions of
 * the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
 * EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
 * EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
 * OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
 * ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
 * DEALINGS IN THE SOFTWARE.
 *
 * Each logo is its owner's trademark; use one only to refer to its product.
 */
// The notice lives here rather than beside each logo because every logo imports
// this module, so it ships with whichever logos a host bundles.
import type { IconProps, IconType } from '../icons/glyph'

/** A one-color logo in the text's color, at the text's size. */
export function brand(viewBox: string, ...paths: string[]): IconType {
  // biome-ignore lint/correctness/noComponentHookFactories: the factory runs at module initialization, preserving component identity
  function Icon({
    title,
    size = '1em',
    color = 'currentColor',
    // Stroke settings are for outline icons; a logo is filled.
    strokeWidth: _strokeWidth,
    children,
    ...props
  }: IconProps) {
    const named = Boolean(title || props['aria-label'] || props['aria-labelledby'])
    return (
      // biome-ignore lint/a11y/noSvgWithoutTitle: hidden from assistive technology unless a title or label names it
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox={viewBox}
        fill={color}
        {...(named ? { role: 'img' } : { 'aria-hidden': true })}
        {...props}
      >
        {title && <title>{title}</title>}
        {paths.map((d) => (
          <path key={d} d={d} />
        ))}
        {children}
      </svg>
    )
  }
  return Icon
}
