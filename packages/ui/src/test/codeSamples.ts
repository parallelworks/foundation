// Real code in the languages agents write most, each with constructs that run over several lines
// and blank lines inside them, for the tests that hold streamed highlighting to the whole block's.
export const CODE_SAMPLES: Record<string, string> = {
  typescript: `/**
 * Loads a session's transcript.
 *
 * @param id the session
 */
export async function load(id: string): Promise<Message[]> {
  const url = \`/api/sessions/\${encodeURIComponent(
    id,
  )}/transcript?limit=\${LIMIT}\`
  /* A comment that
     runs over lines // with a line comment inside */
  const pattern = /^(?<key>[a-z]+)=(?<value>.*)$/gm
  const body = await fetch(url).then((r) => r.json() as Promise<{ messages: Message[] }>)

  return body.messages.filter((m) => m.role !== 'system')
}
`,
  tsx: `export function Row({ item, onOpen }: RowProps) {
  return (
    <li
      className="flex items-center gap-2"
      data-state={item.open ? 'open' : 'closed'}
    >
      {/* The row's own toggle
          spans two lines */}
      <button type="button" onClick={() => onOpen(item.id)}>
        {item.label}
      </button>
    </li>
  )
}
`,
  python: `import re
from dataclasses import dataclass


@dataclass
class Step:
    """One step of a run.

    Its command runs in the run's own directory,
    and its output is kept.
    """

    name: str
    command: str = ''

    def render(self, env: dict[str, str]) -> str:
        query = f"""
        SELECT * FROM steps
        WHERE name = '{self.name}'
        """
        return re.sub(r"\\$\\{(\\w+)\\}", lambda m: env.get(m.group(1), ''), self.command)
`,
  go: `package main

import (
	"fmt"
	"strings"
)

/* usage is printed
   when no arguments are given. */
const usage = \`usage: tool [flags] <path>

Flags:
  -v  verbose
\`

func main() {
	parts := strings.Split("a,b,c", ",")
	for i, p := range parts {
		fmt.Printf("%d: %q\\n", i, p) // each part
	}
}
`,
  bash: `#!/usr/bin/env bash
set -euo pipefail

cat <<EOF > config.yaml
name: \${NAME}
# not a comment here

region: "us-east-1"
EOF

cat <<'RAW'
$HOME stays as written
RAW

message="first line
second line"
case "$1" in
  start) echo "starting" ;;
  *) echo "usage: $0 start" >&2; exit 1 ;;
esac
`,
  yaml: `jobs:
  build:
    steps:
      - run: |
          set -e
          # not a comment here

          make build
      - name: "quoted
          across lines"
    description: >
      folded text that
      runs on
    tags: [a,
      b, c]
anchor: &base
  retries: 3
derived:
  <<: *base
`,
  rust: `/* outer /* nested */
   still a comment */
fn main() {
    let raw = r#"a "raw" string
spanning lines"#;
    let text = "escaped \\"quote\\"
continued";
    for (i, c) in raw.chars().enumerate() {
        println!("{i}: {c}");
    }
}

impl<'a> Parser<'a> {
    fn next(&mut self) -> Option<&'a str> { None }
}
`,
  html: `<!doctype html>
<html>
<head>
  <style>
    body {
      margin: 0;
    }
  </style>
  <!-- a comment
       over lines -->
</head>
<body class="page"
      data-mode="dark">
  <script>
    const items = [1, 2, 3]
    /* inside the script
       too */
    document.body.append(\`\${items.length}
items\`)
  </script>
</body>
</html>
`,
  sql: `/* Monthly totals,
   by group */
WITH totals AS (
  SELECT group_id, SUM(amount) AS total
  FROM charges
  WHERE note <> 'a note that
spans lines'
  GROUP BY group_id
)
SELECT g.name, t.total
FROM totals t
JOIN groups g ON g.id = t.group_id -- the group's name
ORDER BY t.total DESC;
`,
  markdown: `# Notes

Some *emphasis that
runs on* and a [link](https://example.com).

\`\`\`json
{
  "a": 1
}
\`\`\`

- one
- two
  continued

> a quote
> over lines
`,
  c: `#include <stdio.h>

#if 0
this is not compiled
#endif

/* a block comment
 * over lines
 */
#define MAX(a, b) \\
  ((a) > (b) ? (a) : (b))

int main(void) {
  const char *s = "a string";
  printf("%d %s\\n", MAX(1, 2), s);
  return 0;
}
`,
  json: `{
  "name": "sample",
  "scripts": {
    "build": "vite build"
  },
  "list": [
    1,
    "two",
    { "three": true }
  ]
}
`,
}

/** The TypeScript sample with Windows line endings, so chunks can end between a carriage return
 *  and its newline. */
export const CRLF_SAMPLE = (CODE_SAMPLES['typescript'] ?? '').replace(/\n/g, '\r\n')
