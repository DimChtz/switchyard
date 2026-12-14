import { describe, expect, it } from 'vitest'
import { askPhrase } from './askPhrase'

describe('what an agent asks to do', () => {
  it('reads as a request, not as what it is doing', () => {
    expect(askPhrase('Running npm test')).toBe('run npm test')
    expect(askPhrase('Editing my file.ts')).toBe('edit my file.ts')
    expect(askPhrase('Searching the web for vite')).toBe('search the web for vite')
    expect(askPhrase('Using github create_pr')).toBe('use github create_pr')
    expect(askPhrase('Something odd')).toBe('go ahead: Something odd')
    expect(askPhrase(null)).toBe('go ahead')
  })
})
