// The language an edited file is written in, by its name; it imports nothing, so a host without a DOM reads
// files' languages as the diffs do.
const EXT_LANG: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'tsx',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  go: 'go',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  java: 'java',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hh: 'cpp',
  hpp: 'cpp',
  hxx: 'cpp',
  cu: 'cpp',
  cuh: 'cpp',
  cs: 'csharp',
  php: 'php',
  swift: 'swift',
  kt: 'kotlin',
  kts: 'kotlin',
  scala: 'scala',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  sbatch: 'shellscript',
  slurm: 'shellscript',
  pbs: 'shellscript',
  fish: 'fish',
  ps1: 'powershell',
  sql: 'sql',
  json: 'json',
  jsonc: 'jsonc',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  cfg: 'ini',
  xml: 'xml',
  html: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  md: 'markdown',
  mdx: 'mdx',
  vue: 'vue',
  svelte: 'svelte',
  tf: 'terraform',
  tfvars: 'terraform',
  hcl: 'hcl',
  proto: 'proto',
  graphql: 'graphql',
  gql: 'graphql',
  dockerfile: 'dockerfile',
  lua: 'lua',
  r: 'r',
  pl: 'perl',
  ex: 'elixir',
  exs: 'elixir',
  zig: 'zig',
  f90: 'fortran-free-form',
  f95: 'fortran-free-form',
  f03: 'fortran-free-form',
  f08: 'fortran-free-form',
  f: 'fortran-fixed-form',
  for: 'fortran-fixed-form',
  mk: 'make',
  cmake: 'cmake',
  diff: 'diff',
  patch: 'diff',
}

// Files known by their whole name, in lowercase.
const BY_NAME: Readonly<Record<string, string>> = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  makefile: 'make',
  gnumakefile: 'make',
  'cmakelists.txt': 'cmake',
  '.bashrc': 'shellscript',
  '.bash_profile': 'shellscript',
  '.zshrc': 'shellscript',
  '.profile': 'shellscript',
}

/** The Shiki language a file is written in, by its name; null when it can't tell, which skips coloring rather than guessing. */
export function languageForPath(path: unknown): string | null {
  if (typeof path !== 'string') {
    return null
  }
  const name = (path.split('/').pop() ?? '').toLowerCase()
  // Own keys only: a file named constructor must not read as Object's.
  if (Object.hasOwn(BY_NAME, name)) {
    return BY_NAME[name] ?? null
  }
  if (name.startsWith('dockerfile.')) {
    return 'dockerfile'
  }
  const dot = name.lastIndexOf('.')
  if (dot <= 0) {
    return null
  }
  const extension = name.slice(dot + 1)
  return Object.hasOwn(EXT_LANG, extension) ? (EXT_LANG[extension] ?? null) : null
}
