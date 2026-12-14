import { describe, expect, it, vi } from 'vitest'

vi.mock('../store/AppStore', () => ({ useAppSelector: () => null, useDispatch: () => () => {}, shallowEqual: () => true }))
vi.mock('./agentControl', () => ({ agentSessionId: (id: string) => id }))
vi.mock('./termScreen', () => ({ noteSlash: () => {} }))
import { splitSent } from './sentParts'
import { messageOf } from './composer'
import { PLAN_ASK } from './sentPhrases'

describe('a sent message, split back into what you typed and what you attached', () => {
  it('takes the message box’s own message apart again', () => {
    const msg = messageOf({
      text: 'Fix the flicker',
      plan: true,
      chips: [
        { id: '1', kind: 'file', label: 'a.ts', text: '@src/a.ts' },
        { id: '2', kind: 'task', label: 'SY-4 · Login', text: 'For reference - task SY-4 ("Login") works in C:/w on branch b. Look at what it did there before answering.' },
        { id: '3', kind: 'snippet', label: 'ts · 3 lines', text: '```ts\nconst a = 1\n\nconst b = 2\n```' },
        { id: '4', kind: 'snippet', label: 'quote', text: '> It works\n> mostly' },
        { id: '5', kind: 'image', label: 'x.png', text: 'C:/x.png' },
        { id: '6', kind: 'image', label: 'y.png', text: 'C:/y.png' }
      ]
    })
    const s = splitSent(msg)
    expect(s.text).toBe('Fix the flicker')
    expect(s.plan).toBe(true)
    expect(s.images).toEqual(['C:/x.png', 'C:/y.png'])
    expect(s.parts.map((p) => [p.kind, p.label])).toEqual([
      ['file', 'a.ts'],
      ['task', 'SY-4 · Login'],
      ['snippet', 'ts · 3 lines'],
      ['quote', 'It works mostly']
    ])
  })

  it('leaves a plain message as it is', () => {
    expect(splitSent('Hello\n\nthere')).toEqual({ text: 'Hello\n\nthere', parts: [], plan: false, images: [] })
  })

  it('keeps code you typed in the middle of your message', () => {
    const s = splitSent('Look:\n\n```\nx\n```\n\nwhy?')
    expect(s.text).toBe('Look:\n\n```\nx\n```\n\nwhy?')
    expect(s.parts).toEqual([])
  })

  it('takes a message that is only an attachment', () => {
    const s = splitSent(`@src/a.ts\n\n${PLAN_ASK}`)
    expect(s).toMatchObject({ text: '', plan: true, parts: [{ kind: 'file', label: 'a.ts' }] })
  })

  it('reads images at the end of a description’s line', () => {
    expect(splitSent('Look [image: /x/a.png] Images (open and look at them): /x/a.png')).toMatchObject({ text: 'Look [image: /x/a.png]', images: ['/x/a.png'] })
  })
})
