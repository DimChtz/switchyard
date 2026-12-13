import { describe, expect, it } from 'vitest'
import { shellCommands } from './shellCommands'

describe('a code block’s commands, to run', () => {
  it('takes a shell block as it is, without comments', () => {
    expect(shellCommands('# install\nnpm install\nnpm test', 'bash')).toBe('npm install\nnpm test')
    expect(shellCommands('Get-ChildItem', 'powershell')).toBe('Get-ChildItem')
  })

  it('takes only the prompted lines of a console session', () => {
    expect(shellCommands('$ npm test\n> switchyard@1.0.0 test\n✓ 42 passed', 'console')).toBe('npm test')
  })

  it('runs an unmarked block only when every line is a command', () => {
    expect(shellCommands('git status\nnpm run lint', '')).toBe('git status\nnpm run lint')
    expect(shellCommands('extensions={[...languageFor(path)]}', '')).toBeNull()
    expect(shellCommands('npm test', 'ts')).toBeNull()
    expect(shellCommands('   ', 'bash')).toBeNull()
  })
})
