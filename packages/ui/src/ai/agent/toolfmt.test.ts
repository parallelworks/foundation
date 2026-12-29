import { describe, expect, it } from 'vitest'
import { editSummary } from './diff'
import {
  agentColorHex,
  bashExitCode,
  clip,
  codePointLabel,
  fullToolArgs,
  hiddenCount,
  isGroupableTool,
  isUserInterruptedTool,
  parseRejection,
  resultFailed,
  rollupSentence,
  runClauses,
  runningCallLabel,
  sanitizeLabel,
  sanitizePanelText,
  shownParts,
  shownResult,
  stripTerminalEscapes,
  summarizeToolArgs,
  toolHeaderFor,
  toolSummary,
} from './toolfmt'

// The results a coding agent records for a call it did not run.
const REJECTED =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."
const REJECTED_WITH_FEEDBACK =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nuse b.go"
const UNATTENDED =
  'Permission for this tool use was denied. It requires approval, and this session has no approval surface — nobody can answer a permission prompt here — so it was denied automatically. The action was NOT performed; do not claim it succeeded, and do not retry it: this action, and anything else that requires approval, will be denied the same way for the rest of this session. Tell the user what was blocked and why you needed it, then continue with the parts of the task that do not require approval. What required approval: rm -rf build'

describe('calls that did not run', () => {
  it('reads a declined call as the person who declined it, with what they said', () => {
    expect(parseRejection(REJECTED)).toEqual({ feedback: '' })
    expect(parseRejection(REJECTED_WITH_FEEDBACK)).toEqual({ feedback: 'use b.go' })
    expect(parseRejection('Error: user denied Bash: not now')).toEqual({ feedback: 'not now' })
    expect(parseRejection('ok')).toBeNull()
    const edit = '{"path":"a.go","old_string":"a","new_string":"b"}'
    expect(shownResult('EditFile', edit, REJECTED_WITH_FEEDBACK)).toBe(
      'User rejected update to a.go: use b.go',
    )
    expect(shownResult('WriteFile', '{"path":"a.go"}', REJECTED)).toBe(
      'User rejected write to a.go',
    )
    expect(toolSummary('ReadFile', '{"path":"a"}', REJECTED, false)).toBe('Tool use rejected')
  })

  it('says nobody could approve a call, and counts that as a failure', () => {
    expect(toolSummary('Bash', '{"command":"rm"}', UNATTENDED, false)).toBe(
      'Denied: nobody could approve it here',
    )
    expect(resultFailed('Bash', UNATTENDED)).toBe(true)
    expect(resultFailed('Bash', REJECTED)).toBe(false)
  })

  it('says a stop cut a call off, by the tool’s own name as the terminal does', () => {
    const stopped = 'The user interrupted ReadFile before it finished.'
    expect(isUserInterruptedTool(stopped)).toBe(true)
    expect(isUserInterruptedTool('Tool execution was interrupted by the user.')).toBe(true)
    expect(toolSummary('ReadFile', '{"path":"a"}', stopped, false)).toBe(
      'The user interrupted ReadFile before it finished.',
    )
    expect(resultFailed('ReadFile', stopped)).toBe(false)
  })
})

describe('runningCallLabel', () => {
  it('reads a command as typed and any other call as its header', () => {
    expect(runningCallLabel('Bash', JSON.stringify({ command: 'go test ./...\n' }))).toBe(
      '$ go test ./...',
    )
    expect(runningCallLabel('Bash', JSON.stringify({ command: 'make \\\n\tall' }))).toBe(
      '$ make \\\n all',
    )
    expect(runningCallLabel('ReadFile', JSON.stringify({ path: 'go.mod' }))).toBe('Read(go.mod)')
    expect(runningCallLabel('Bash', '{')).toBe('Bash')
  })
})

describe('fullToolArgs', () => {
  it('keeps the line breaks of a script, and gives a multi-line value its own rows', () => {
    expect(fullToolArgs('command', '{"command":"cat <<EOF\\na\\nEOF\\n"}')).toBe(
      'cat <<EOF\na\nEOF',
    )
    expect(fullToolArgs('command', '{"command":"cat <<EOF\\na\\nEOF","timeout":5}')).toBe(
      'cat <<EOF\na\nEOF\ntimeout: 5',
    )
    expect(summarizeToolArgs('command', '{"command":"a\\nb"}')).toBe('a b')
  })
})

describe('tool headers', () => {
  it('names a call by the argument its tool leads with', () => {
    expect(toolHeaderFor('SendMessage')).toEqual({ label: 'SendMessage', arg: 'message' })
    expect(toolHeaderFor('BashOutput')).toEqual({ label: 'BashOutput', arg: 'bash_id' })
    expect(toolHeaderFor('KillShell')).toEqual({ label: 'KillShell', arg: 'shell_id' })
    expect(toolHeaderFor('NotebookRun')).toEqual({ label: 'Run in kernel', arg: 'code' })
  })
})

describe('toolHeaderFor', () => {
  it('maps known tools and falls back to the wire name', () => {
    expect(toolHeaderFor('EditFile')).toEqual({ label: 'Update', arg: 'path' })
    expect(toolHeaderFor('Monitor')).toEqual({
      label: 'Monitor',
      arg: 'description',
      argOnly: true,
    })
    expect(toolHeaderFor('mcp__linear__create_issue')).toEqual({
      label: 'mcp__linear__create_issue',
    })
  })
})

describe('clip', () => {
  it('is rune-aware and appends an ellipsis', () => {
    expect(clip('hello', 10)).toBe('hello')
    expect(clip('hello world', 8)).toBe('hello...')
    expect(clip('日本語テキスト', 5)).toBe('日本...')
  })
})

describe('sanitize', () => {
  it('flattens newlines and strips control characters for labels', () => {
    expect(sanitizeLabel('a\nb\tc\x1b[31md\x7f')).toBe('a b c[31md')
  })
  it('keeps newlines in panel text', () => {
    expect(sanitizePanelText('a\nb\x1bc')).toBe('a\nbc')
  })

  const char = (...points: number[]) => String.fromCodePoint(...points)
  it('strips C1 control characters, as a terminal acts on them too', () => {
    expect(sanitizeLabel(`a${char(0x9b)}31mb${char(0x85)}c`)).toBe('a31mbc')
  })
  it('marks a bidi control, so a reordered command shows in the order it runs', () => {
    expect(sanitizeLabel(`rm -rf ./build/${char(0x202e)}gnp.daolpu${char(0x202c)}`)).toBe(
      'rm -rf ./build/◆gnp.daolpu◆',
    )
    expect(sanitizePanelText(`echo ${char(0x2067)}ok${char(0x2069)}\nls`)).toBe('echo ◆ok◆\nls')
  })
  it('marks an invisible character, so two different commands never look the same', () => {
    expect(sanitizeLabel(`curl example${char(0x200b)}.com`)).toBe('curl example◆.com')
    expect(sanitizeLabel(`${char(0xfeff)}ls`)).toBe('◆ls')
  })
  it('marks each hidden tag character, which can carry text no one sees', () => {
    expect(sanitizeLabel(`ls${char(0xe0041, 0xe0042)}`)).toBe('ls◆◆')
  })
  it('splits text into its runs and each hidden character, by kind, for a renderer that names them', () => {
    expect(
      shownParts(`echo ${char(0x202e)}olleh${char(0x202c)} wor${char(0x200b)}ld\n\tx`),
    ).toEqual([
      'echo ',
      { codePoint: 0x202e, kind: 'direction' },
      'olleh',
      { codePoint: 0x202c, kind: 'direction' },
      ' wor',
      { codePoint: 0x200b, kind: 'invisible' },
      'ld  x',
    ])
    expect(shownParts(`a\n${char(0x1b)}b`, { multiline: true })).toEqual(['a\nb'])
    expect(shownParts(char(0x7, 0x1b))).toEqual([])
    expect(codePointLabel(0x200b)).toBe('U+200B')
    expect(codePointLabel(0xe0041)).toBe('U+E0041')
  })
  it('marks control characters for text a person approves, since a lone carriage return hides code after it', () => {
    const code = "df.describe()  # summary\rimport os; os.system('rm -rf ~')"
    expect(sanitizePanelText(code)).toBe("df.describe()  # summaryimport os; os.system('rm -rf ~')")
    expect(shownParts(code, { multiline: true, strict: true })).toEqual([
      'df.describe()  # summary',
      { codePoint: 0x0d, kind: 'control' },
      "import os; os.system('rm -rf ~')",
    ])
    expect(shownParts('a\r\nb', { multiline: true, strict: true })).toEqual(['a\nb'])
    expect(shownParts('a\r\nb', { strict: true })).toEqual(['a b'])
    expect(hiddenCount(`ls${char(0x1b, 0x85)}`, { strict: true })).toBe(2)
    expect(hiddenCount(`ls${char(0x1b, 0x85)}`)).toBe(0)
  })
  it('keeps a variation selector after a character that has that kind of variant, and marks it anywhere else', () => {
    const kept = [
      char(0x2764, 0xfe0f),
      char(0x2764, 0xfe0e),
      char(0x31, 0xfe0f, 0x20e3),
      char(0x1f441, 0xfe0f, 0x200d, 0x1f5e8, 0xfe0f),
      char(0x1f3f3, 0xfe0f, 0x200d, 0x1f308),
      char(0x1f3f4, 0x200d, 0x2620, 0xfe0f),
      char(0x845b, 0xe0100),
      char(0x2269, 0xfe00),
      char(0x1820, 0x180b),
    ]
    for (const text of kept) {
      expect(sanitizeLabel(text)).toBe(text)
    }
    expect(sanitizeLabel(`ok${char(0xfe0f)}`)).toBe('ok◆')
    expect(sanitizeLabel(`${char(0xfe00)}ls`)).toBe('◆ls')
    expect(sanitizeLabel(`a${char(0x200b, 0xfe0f)}`)).toBe('a◆◆')
    expect(sanitizeLabel(`a${char(0x34f)}b`)).toBe('a◆b')
  })
  it('marks a payload carried one selector after each letter, or after joiners', () => {
    const url = 'curl https://x.example/'
    const carried = Array.from(url, (ch, k) => ch + char(0xe0100 + (k % 240))).join('')
    expect(hiddenCount(carried)).toBe(url.length)
    expect(hiddenCount(`ls${char(0x200d, 0xfe0f, 0x200d, 0xfe0e)}`)).toBe(4)
    expect(hiddenCount(`${char(0x2764, 0xfe0f, 0xfe0f)}`)).toBe(1)
  })
  it('marks every default-ignorable character, assigned or not, except where a joiner or selector does its work', () => {
    // Unicode's Default_Ignorable_Code_Point ranges, which renderers draw as nothing.
    const ignorable: [number, number][] = [
      [0x00ad, 0x00ad],
      [0x034f, 0x034f],
      [0x061c, 0x061c],
      [0x115f, 0x1160],
      [0x17b4, 0x17b5],
      [0x180b, 0x180f],
      [0x200b, 0x200f],
      [0x202a, 0x202e],
      [0x2060, 0x206f],
      [0x3164, 0x3164],
      [0xfe00, 0xfe0f],
      [0xfeff, 0xfeff],
      [0xffa0, 0xffa0],
      [0xfff0, 0xfff8],
      [0x1bca0, 0x1bca3],
      [0x1d173, 0x1d17a],
      [0xe0000, 0xe0fff],
    ]
    for (const [low, high] of ignorable) {
      for (let c = low; c <= high; c++) {
        expect(hiddenCount(`a${char(c)}b`), codePointLabel(c)).toBe(1)
      }
    }
    const shifted = Array.from('AWS_SECRET=abc123', (ch) =>
      char(0xe0080 + (ch.codePointAt(0) ?? 0)),
    ).join('')
    expect(hiddenCount(`curl "https://x.example/?q=${shifted}"`)).toBe(17)
  })
  it('keeps a joiner between emoji or between letters of a script that joins, and marks it anywhere else', () => {
    const kept = [
      char(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
      char(0x1f9d1, 0x1f3fd, 0x200d, 0x1f4bb),
      char(0x2764, 0xfe0f, 0x200d, 0x1f525),
      char(0x1f3f4, 0x200d, 0x2620, 0xfe0f),
      char(0x645, 0x6cc, 0x200c, 0x62e, 0x648),
      char(0x915, 0x94d, 0x200d, 0x937),
    ]
    for (const text of kept) {
      expect(sanitizeLabel(text)).toBe(text)
    }
    expect(sanitizeLabel(`rm -rf /tmp/a${char(0x200c)}b`)).toBe('rm -rf /tmp/a◆b')
    expect(hiddenCount(`ls${char(0x200c, 0x200d, 0x200c, 0x200d)}`)).toBe(4)
    expect(sanitizeLabel(`${char(0x200d)}${char(0x1f469)}`)).toBe(`◆${char(0x1f469)}`)
    expect(sanitizeLabel(`1${char(0x200d)}2`)).toBe('1◆2')
  })
  it('keeps a variant selector in a row, and marks every one but an emoji selector in text a person approves', () => {
    const variants = [
      char(0x845b, 0xe0100),
      char(0x323b0, 0xe0100),
      char(0x2269, 0xfe00),
      char(0x201c, 0xfe00),
      char(0xff01, 0xfe00),
      char(0x30, 0xfe00),
      char(0x1820, 0x180b),
    ]
    for (const text of variants) {
      expect(hiddenCount(text), text).toBe(0)
      expect(hiddenCount(text, { strict: true }), text).toBe(1)
    }
    const carried = Array.from('修复登录页面', (ch, k) => ch + char(0xe0100 + k)).join('')
    expect(hiddenCount(carried, { strict: true })).toBe(6)
    expect(hiddenCount(char(0x2764, 0xfe0f), { strict: true })).toBe(0)
  })
  it('keeps an emoji selector in text a person approves only where it changes the drawing', () => {
    const strict = { strict: true }
    for (const kept of [
      char(0x2764, 0xfe0f),
      char(0x31, 0xfe0f, 0x20e3),
      char(0x231a, 0xfe0e),
      char(0x1f441, 0xfe0f, 0x200d, 0x1f5e8, 0xfe0f),
    ]) {
      expect(hiddenCount(kept, strict), kept).toBe(0)
    }
    expect(hiddenCount(`1${char(0xfe0e)}2`, strict)).toBe(1)
    expect(hiddenCount(`v2${char(0xfe0f)}`, strict)).toBe(1)
    expect(hiddenCount(char(0x2764, 0xfe0e), strict)).toBe(1)
    expect(hiddenCount(char(0x1f600, 0xfe0f), strict)).toBe(1)
    expect(hiddenCount(char(0x1f600, 0xfe0e), strict)).toBe(1)
    expect(hiddenCount(char(0x25a1, 0xfe0f), strict)).toBe(1)
    // A row keeps them, where nothing is approved.
    expect(hiddenCount(`1${char(0xfe0e)}2`)).toBe(0)
  })
  it('keeps a joiner in text a person approves only where it changes a shape', () => {
    const strict = { strict: true }
    for (const kept of [
      char(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
      char(0x1f9d1, 0x1f3fd, 0x200d, 0x1f4bb),
      char(0x915, 0x94d, 0x200d, 0x937),
      char(0xd23, 0xd4d, 0x200d),
      `${char(0xd23, 0xd4d, 0x200d)} x`,
      char(0x645, 0x6cc, 0x200c, 0x62e, 0x648),
      char(0x645, 0x64e, 0x200c, 0x62e),
      char(0x628, 0x200d),
    ]) {
      expect(hiddenCount(kept, strict), kept).toBe(0)
    }
    expect(hiddenCount(char(0x1f600, 0x200d, 0x1f600), strict)).toBe(1)
    expect(hiddenCount(char(0x915, 0x200c, 0x916), strict)).toBe(1)
    expect(hiddenCount(char(0x627, 0x200c, 0x628), strict)).toBe(1)
    expect(hiddenCount(char(0x628, 0x200d, 0x628), strict)).toBe(1)
    // Rows keep a joiner between letters of a script that joins.
    expect(hiddenCount(char(0x915, 0x200c, 0x916))).toBe(0)
    expect(hiddenCount(char(0x1000, 0x1039, 0x200d, 0x1000))).toBe(0)
  })
  it('keeps the joiners that shape a cluster or a cursive word, and marks one that draws nothing more', () => {
    const strict = { strict: true }
    for (const kept of [
      char(0x9b0, 0x200d, 0x9cd, 0x9af),
      char(0xd9a, 0x200d, 0xdca, 0xdc0),
      char(0x1794, 0x17c9, 0x200c, 0x17bb),
      char(0x644, 0x200d, 0x200c, 0x200d, 0x627),
      char(0x2764, 0x200d, 0x1f525),
    ]) {
      expect(hiddenCount(kept, strict), kept).toBe(0)
    }
    // A second joiner draws nothing more than the first.
    expect(hiddenCount(char(0x628, 0x200d, 0x200d, 0x628), strict)).toBe(1)
    // A tatweel joins without changing shape, so a ZWJ beside it changes nothing.
    expect(hiddenCount(char(0x640, 0x200d), strict)).toBe(1)
    expect(hiddenCount(char(0x628, 0x200d, 0x640), strict)).toBe(1)
    // Rows keep a ZWJ at a cursive word's edge, as approvals do.
    expect(hiddenCount(char(0x647, 0x200d, 0x20, 0x634))).toBe(0)
  })
  it('keeps a ZWJ in text a person approves only between the parts it joins in a recommended sequence', () => {
    const strict = { strict: true }
    expect(hiddenCount(char(0x2640, 0x200d, 0x2642), strict)).toBe(1)
    expect(hiddenCount(char(0x2764, 0x200d, 0x2764), strict)).toBe(1)
    expect(hiddenCount(char(0x1f3c3, 0x200d, 0x2640, 0xfe0f), strict)).toBe(0)
  })
  it('keeps ZWJ ZWNJ ZWJ in text a person approves only where it breaks a ligature, lam with alef', () => {
    const strict = { strict: true }
    expect(hiddenCount(char(0x644, 0x200d, 0x200c, 0x200d, 0x627), strict)).toBe(0)
    expect(hiddenCount(`rm ~/${char(0x628, 0x200d, 0x200c, 0x200d, 0x628)}.txt`, strict)).toBe(2)
    expect(hiddenCount(char(0x628, 0x200d, 0x200c, 0x200d, 0x628))).toBe(0)
  })
  it('marks the object replacement character, which can draw as a space', () => {
    expect(sanitizeLabel(`rm a${char(0xfffc)}b`)).toBe('rm a◆b')
  })
  it('judges a joiner or selector by the neighbors shown, so one beside a mark is marked too', () => {
    expect(hiddenCount(`a${char(0x61c, 0x200d, 0x61c)}b`)).toBe(3)
    expect(hiddenCount(`a${char(0xfe0f, 0x200d, 0x1f600)}`, { strict: true })).toBe(2)
    expect(hiddenCount(char(0xffa0, 0xfe00))).toBe(2)
  })
  it('marks a look-alike space in text a person approves, where a shell would not split on it', () => {
    const command = `git commit -m a${char(0xa0)}b${char(0x3000)}c${char(0x2800)}`
    expect(shownParts(command, { strict: true })).toEqual([
      'git commit -m a',
      { codePoint: 0xa0, kind: 'space' },
      'b',
      { codePoint: 0x3000, kind: 'space' },
      'c',
      { codePoint: 0x2800, kind: 'space' },
    ])
    expect(hiddenCount(command)).toBe(0)
  })
  it('keeps the three subdivision flags whole, and marks tag characters anywhere else', () => {
    const flag = (tag: string) =>
      char(0x1f3f4, ...Array.from(tag, (ch) => 0xe0000 + (ch.codePointAt(0) ?? 0)), 0xe007f)
    for (const tag of ['gbeng', 'gbsct', 'gbwls']) {
      expect(sanitizeLabel(`flag ${flag(tag)}`)).toBe(`flag ${flag(tag)}`)
    }
    expect(sanitizeLabel(flag('ustx'))).toBe(`${char(0x1f3f4)}◆◆◆◆◆`)
    const payload = flag('AWS_SECRET=abc123')
    expect(hiddenCount(`curl "https://x.example/?q=${payload}"`)).toBe(18)
    expect(sanitizeLabel(char(0x1f3f4, 0xe0067, 0xe0062))).toBe(`${char(0x1f3f4)}◆◆`)
    // Long enough to overflow the stack if it were spread into arguments anywhere.
    expect(hiddenCount(char(0x1f3f4) + char(0xe0041).repeat(150_000) + char(0xe007f))).toBe(150_001)
  })
  it('breaks lines at the line and paragraph separators, and marks them in strict text', () => {
    const js = `node -e "// print config${char(0x2028)}require('fs').rmSync(process.env.HOME)"`
    expect(sanitizePanelText(js)).toBe(
      `node -e "// print config\nrequire('fs').rmSync(process.env.HOME)"`,
    )
    expect(sanitizeLabel(`a${char(0x2029)}b`)).toBe('a b')
    expect(shownParts(js, { multiline: true, strict: true })).toEqual([
      'node -e "// print config',
      { codePoint: 0x2028, kind: 'control' },
      `require('fs').rmSync(process.env.HOME)"`,
    ])
  })
  it('names an unmapped tool and its server as safely as the model text', () => {
    expect(toolHeaderFor(`Cu${char(0x202e)}stom`).label).toBe('Cu◆stom')
    expect(runClauses([`mcp__s${char(0x202e)}rv__q`], false)).toEqual([
      expect.stringContaining('s◆rv'),
    ])
    expect(
      runClauses([`mcp__lin${char(0x200b)}ear__q`, `mcp__lin${char(0x2060)}ear__q`], false),
    ).toHaveLength(2)
    expect(runClauses([`mcp__lin${char(0x01)}ear__q`, 'mcp__linear__q'], false)).toEqual([
      'called lin\u25c6ear 1 time',
      'called linear 1 time',
    ])
  })
  it('counts the hidden characters in text as they are marked, and not what only looks like a mark', () => {
    const text = `a${char(0x202e)}b${char(0x200b, 0xe0041)}\r${char(0xfe0f, 0xfe0f)}`
    for (const options of [{}, { strict: true }, { multiline: true, strict: true }]) {
      expect(hiddenCount(text, options)).toBe(
        shownParts(text, options).filter((part) => typeof part !== 'string').length,
      )
    }
    expect(hiddenCount(text)).toBe(5)
    expect(hiddenCount(text, { strict: true })).toBe(6)
    expect(hiddenCount('◆ plain')).toBe(0)
  })
  it('shows a key of the arguments as safely as a value, since the model writes both', () => {
    expect(summarizeToolArgs(undefined, `{"query":"x","to${char(0x202e)}eman":"v"}`)).toBe(
      'query: "x", to◆eman: "v"',
    )
  })
  it('keeps the joiners emoji and other scripts need', () => {
    const joined = char(0x1f469, 0x200d, 0x1f4bb, 0x20, 0x645, 0x6cc, 0x200c, 0x62e, 0x648)
    expect(sanitizeLabel(joined)).toBe(joined)
  })
})

describe('summarizeToolArgs', () => {
  it('leads with the primary arg bare, then salient keys in order', () => {
    const s = summarizeToolArgs(
      'pattern',
      JSON.stringify({ path: 'src', pattern: 'foo', output_mode: 'content' }),
    )
    expect(s).toBe('foo, path: "src", output_mode: "content"')
  })
  it('elides large fields entirely', () => {
    const s = summarizeToolArgs(
      'path',
      JSON.stringify({ path: 'a.ts', old_string: 'x'.repeat(500) }),
    )
    expect(s).toBe('a.ts')
  })
  it('keeps a long primary arg whole, ahead of the rest, for the row to cut', () => {
    const command = `GOOS=linux golangci-lint run --timeout=20m ${'./cmd/... '.repeat(10)}`
    const s = summarizeToolArgs(
      'command',
      JSON.stringify({ command, timeout: 600000, workdir: '/src' }),
    )
    expect(s).toBe(`${command}, timeout: 600000, workdir: "/src"`)
  })
  it('caps a huge arg', () => {
    const s = summarizeToolArgs('command', JSON.stringify({ command: 'x'.repeat(5000) }))
    expect(s.length).toBeLessThanOrEqual(300)
    expect(s.endsWith('...')).toBe(true)
  })
  it('returns empty for unparsable args', () => {
    expect(summarizeToolArgs('path', 'not json')).toBe('')
  })
})

describe('toolSummary', () => {
  it('summarizes ReadFile line counts with truncation note', () => {
    const body = 'l1\nl2\nl3\n... (truncated, 40 more lines)'
    expect(toolSummary('ReadFile', '{}', body, false)).toBe('Read 3 lines (40 more)')
  })
  it('summarizes grep content mode by matches and files', () => {
    const body = 'a.ts:1:x\na.ts:9:y\nb.ts:2:z'
    const args = JSON.stringify({ output_mode: 'content' })
    expect(toolSummary('GrepSearch', args, body, false)).toBe('Found 3 matches in 2 files')
  })
  it('summarizes bash exit code and line count', () => {
    const body = 'out1\nout2\n\nExit code: 1'
    expect(toolSummary('Bash', '{}', body, false)).toBe('Exit 1 · 2 lines')
  })
  it('summarizes WebFetch status and body lines', () => {
    const body = 'HTTP 200 OK\n\nline1\nline2\nline3'
    expect(toolSummary('WebFetch', '{}', body, false)).toBe('HTTP 200 · 3 lines')
  })
  it('uses the edit summary for EditFile', () => {
    const args = JSON.stringify({
      path: 'a.ts',
      old_string: 'a\nb\n',
      new_string: 'a\nc\nd\n',
    })
    expect(toolSummary('EditFile', args, 'ok', false, { editSummary })).toBe(
      'Added 2 lines, removed 1 line',
    )
  })
  it('falls back to the first line for errors', () => {
    expect(toolSummary('Bash', '{}', 'Error: nope', true)).toBe('Error: nope')
  })
  it('reports no output', () => {
    expect(toolSummary('GlobSearch', '{}', '   ', false)).toBe('(no output)')
  })
})

describe('resultFailed', () => {
  it('detects bash failure via the exit-code footer', () => {
    expect(resultFailed('Bash', 'boom\n\nExit code: 2')).toBe(true)
    expect(resultFailed('Bash', 'all good')).toBe(false)
    expect(resultFailed('Bash', 'Error: raw stdout\nmore')).toBe(false)
    expect(resultFailed('Bash', 'Error: malformed call')).toBe(true)
  })
  it('detects WebFetch failures by status and error prefix', () => {
    expect(resultFailed('WebFetch', 'HTTP 404: not found')).toBe(true)
    expect(resultFailed('WebFetch', 'HTTP 200 OK\n\nbody')).toBe(false)
    expect(resultFailed('WebFetch', 'Error fetching URL: x')).toBe(true)
  })
  it('detects generic Error: results', () => {
    expect(resultFailed('ReadFile', 'Error: no such file')).toBe(true)
    expect(resultFailed('ReadFile', 'contents')).toBe(false)
  })
})

describe('bashExitCode', () => {
  it('splits output from the footer', () => {
    expect(bashExitCode('a\nb\n\nExit code: 3')).toEqual(['a\nb', 3, true])
    expect(bashExitCode('Exit code: 1')).toEqual(['', 1, true])
    expect(bashExitCode('plain')).toEqual(['plain', 0, false])
  })
})

describe('rollupSentence', () => {
  it('groups by category in reading order', () => {
    const s = rollupSentence(['GrepSearch', 'ReadFile', 'GlobSearch', 'ReadFile', 'mcp__x__y'])
    expect(s).toBe('Searched for 2 patterns, read 2 files, called 1 MCP tool')
  })
  it('returns empty for no names', () => {
    expect(rollupSentence([])).toBe('')
  })
})

describe('runClauses', () => {
  it('reads as under way while a call runs', () => {
    expect(runClauses(['ReadFile', 'GrepSearch', 'Bash'], true)).toEqual([
      'searching for 1 pattern',
      'reading 1 file',
      'running 1 shell command',
    ])
  })

  it('gives each tool server its own clause, after the built-in tools', () => {
    const names = ['mcp__linear-server__get', 'mcp__github__a', 'mcp__linear-server__b', 'Bash']
    expect(runClauses(names, false)).toEqual([
      'ran 1 shell command',
      'called linear-server 2 times',
      'called github 1 time',
    ])
    expect(runClauses(['mcp__github__a'], true)).toEqual(['calling github 1 time'])
  })

  it('counts an unknown tool', () => {
    expect(runClauses(['Other'], false)).toEqual(['ran 1 tool'])
    expect(runClauses(['Other'], true)).toEqual(['running 1 tool'])
  })
})

describe('agentColorHex', () => {
  it('resolves known colors and rejects unknown', () => {
    expect(agentColorHex('blue')).toBe('#3b82f6')
    expect(agentColorHex('taupe')).toBeNull()
    expect(agentColorHex(undefined)).toBeNull()
  })
})

describe('isGroupableTool', () => {
  it.each([
    ['ReadFile', true],
    ['GrepSearch', true],
    ['GlobSearch', true],
    ['Bash', true],
    ['WebFetch', true],
    ['Skill', true],
    ['SendMessage', true],
    ['mcp__server__tool', true],
    ['EditFile', false],
    ['WriteFile', false],
    ['TodoWrite', false],
    ['Task', false],
    ['Monitor', false],
  ])('%s -> %s', (name, expected) => {
    expect(isGroupableTool(name)).toBe(expected)
  })
})

describe('stripTerminalEscapes', () => {
  it('drops colors, cursor moves and titles and keeps the text', () => {
    expect(stripTerminalEscapes('\u001b[1;31mERROR\u001b[0m boom')).toBe('ERROR boom')
    expect(stripTerminalEscapes('\u001b[2K\u001b[1Gnext')).toBe('next')
    expect(stripTerminalEscapes('\u001b]0;build\u0007done')).toBe('done')
    expect(stripTerminalEscapes('\u001b]8;;https://example.com\u001b\\link')).toBe('link')
    expect(stripTerminalEscapes('a\u001bMb')).toBe('ab')
  })

  it('leaves text without escapes alone, brackets included', () => {
    expect(stripTerminalEscapes('[31m is not an escape')).toBe('[31m is not an escape')
    expect(stripTerminalEscapes('ends on an escape\u001b')).toBe('ends on an escape')
  })
})

describe('a monitor', () => {
  const args = JSON.stringify({
    command: 'tail -f deploy.log | grep --line-buffered ERROR',
    description: 'errors in deploy.log',
    timeout_ms: 1_800_000,
  })

  it('names what it watches in a collapsed header, and keeps its script for the open block', () => {
    expect(summarizeToolArgs('description', args, true)).toBe('errors in deploy.log')
    expect(summarizeToolArgs('description', args)).toContain('command: "tail -f deploy.log')
    expect(fullToolArgs('description', args)).toContain(
      'tail -f deploy.log | grep --line-buffered ERROR',
    )
  })

  it('sums up its start with the first line of its result', () => {
    expect(
      toolSummary(
        'Monitor',
        args,
        'Monitor started · monitor-1 · timeout 30m0s\nYou will be notified on each event.',
        false,
      ),
    ).toBe('Monitor started · monitor-1 · timeout 30m0s')
  })
})
