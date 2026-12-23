import { describe, expect, it } from 'vitest'
import { languageForPath } from './fileLanguage'

describe('languageForPath', () => {
  it.each([
    ['src/a.ts', 'typescript'],
    ['src/App.tsx', 'tsx'],
    ['cmd/main.go', 'go'],
    ['script.py', 'python'],
    ['config.yaml', 'yaml'],
    ['config.yml', 'yaml'],
    ['Dockerfile', 'dockerfile'],
    ['run.sh', 'shellscript'],
    ['notes.txt', null],
    ['LICENSE', null],
    [undefined, null],
    ['.gitignore', null],
  ])('%s -> %s', (path, expected) => {
    expect(languageForPath(path as string | undefined)).toBe(expected)
  })
})

describe('languageForPath, by whole name and for HPC work', () => {
  it.each([
    ['jobs/run.sbatch', 'shellscript'],
    ['solver.F90', 'fortran-free-form'],
    ['legacy.f', 'fortran-fixed-form'],
    ['kernel.cu', 'cpp'],
    ['build/Makefile', 'make'],
    ['rules.mk', 'make'],
    ['CMakeLists.txt', 'cmake'],
    ['setup.cfg', 'ini'],
    ['fix.patch', 'diff'],
    ['Dockerfile.dev', 'dockerfile'],
    ['Containerfile', 'dockerfile'],
    ['home/.bashrc', 'shellscript'],
  ])('%s -> %s', (path, expected) => {
    expect(languageForPath(path)).toBe(expected)
  })

  it('reads something that isn’t a path as no language', () => {
    expect(languageForPath(123)).toBeNull()
  })

  it('reads a file named as one of Object’s own properties as no language', () => {
    expect(languageForPath('lib/constructor')).toBeNull()
    expect(languageForPath('fixtures/__proto__')).toBeNull()
    expect(languageForPath('a.constructor')).toBeNull()
  })
})
