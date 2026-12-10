import type { ThemeToken } from './derive'

const TABLE = [
  {
    kind: 'comment',
    scopes: ['comment', 'punctuation.definition.comment'],
    token: '--theme-code-comment',
    fontStyle: 'italic',
  },
  {
    kind: 'keyword',
    scopes: [
      'keyword',
      'storage',
      'storage.type',
      'storage.modifier',
      'constant.language',
      'markup.heading',
      'markup.bold',
    ],
    token: '--theme-code-keyword',
  },
  {
    kind: 'string',
    scopes: ['string', 'markup.inline.raw', 'markup.fenced_code', 'string.regexp'],
    token: '--theme-code-string',
  },
  {
    kind: 'number',
    scopes: ['constant.numeric', 'constant.character', 'constant.other', 'variable.other.constant'],
    token: '--theme-code-number',
  },
  {
    kind: 'function',
    scopes: ['entity.name.function', 'support.function', 'meta.function-call.generic'],
    token: '--theme-code-function',
  },
  {
    kind: 'type',
    scopes: [
      'entity.name.type',
      'entity.name.class',
      'entity.other.inherited-class',
      'support.type',
      'support.class',
    ],
    token: '--theme-code-type',
  },
  {
    kind: 'property',
    scopes: [
      'entity.name.tag',
      'entity.other.attribute-name',
      'variable.other.property',
      'variable.other.object.property',
      'support.type.property-name',
      'meta.object-literal.key',
      'markup.underline.link',
    ],
    token: '--theme-code-property',
  },
  {
    kind: 'text',
    scopes: ['variable', 'punctuation', 'keyword.operator', 'meta.embedded'],
    token: '--theme-code-text',
  },
  { kind: 'inserted', scopes: ['markup.inserted'], token: '--theme-ansi-green' },
  { kind: 'deleted', scopes: ['markup.deleted'], token: '--theme-ansi-red' },
] as const satisfies readonly {
  kind: string
  scopes: readonly string[]
  token: ThemeToken
  fontStyle?: 'italic'
}[]

/** A kind of highlighted code: one for each entry of `CODE_SCOPES`. */
export type CodeKind = (typeof TABLE)[number]['kind']

/** One kind of code: the TextMate scopes that read as it, the token it's drawn in, and its font style. */
export interface CodeKindScopes {
  readonly kind: CodeKind
  readonly scopes: readonly string[]
  readonly token: ThemeToken
  readonly fontStyle?: 'italic'
}

/** How highlighted code is colored: each kind's TextMate scopes and theme token, in the order a syntax theme lists them. Not `CODE_STYLES`, the code palettes a theme chooses among. */
export const CODE_SCOPES: readonly CodeKindScopes[] = Object.freeze(
  TABLE.map((entry) => Object.freeze({ ...entry, scopes: Object.freeze([...entry.scopes]) })),
)
