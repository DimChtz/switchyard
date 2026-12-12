import { useEffect, useRef, useState } from 'react'
import type { Task } from '@shared/types'
import type { Action } from '../../store/types'
import { transcribeAudio } from './voice'

/**
 * Voice mode: talking with an agent, hands-free. It listens until you pause, sends what you said, waits
 * for the agent's turn to end, reads a short version of its answer out loud - and listens again. An
 * approval it asks for is read out too ("yes" or "no" answers it). "Stop voice mode" ends it.
 */

export type VoiceModePhase = 'off' | 'listening' | 'hearing' | 'sending' | 'waiting' | 'speaking'

/** Quieter than this is silence (RMS of 16 kHz samples). */
const SILENCE = 0.012
/** A pause this long after speaking ends what you said. */
const PAUSE_MS = 1400
/** At most this long a turn of yours. */
const MAX_MS = 90_000

/** Records until you've spoken and paused (or `abort` fires); the audio, or null when nothing was said. */
export async function listenOnce(onLevel: (level: number, speaking: boolean) => void, abort: AbortSignal): Promise<Float32Array | null> {
  if (!(await window.api.sys.micAccess())) throw new Error('Switchyard isn’t allowed to use the microphone.')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const ctx = new AudioContext({ sampleRate: 16000 })
  const source = ctx.createMediaStreamSource(stream)
  const proc = ctx.createScriptProcessor(4096, 1, 1)
  const chunks: Float32Array[] = []
  let spoke = false
  let quietSince = 0
  const started = Date.now()
  return new Promise((resolve) => {
    const finish = (said: boolean): void => {
      proc.disconnect()
      source.disconnect()
      for (const t of stream.getTracks()) t.stop()
      void ctx.close()
      abort.removeEventListener('abort', onAbort)
      if (!said || !spoke) return resolve(null)
      const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
      let at = 0
      for (const c of chunks) {
        out.set(c, at)
        at += c.length
      }
      resolve(out)
    }
    const onAbort = (): void => finish(false)
    abort.addEventListener('abort', onAbort)
    proc.onaudioprocess = (e) => {
      const data = new Float32Array(e.inputBuffer.getChannelData(0))
      let sum = 0
      for (const v of data) sum += v * v
      const rms = Math.sqrt(sum / data.length)
      const loud = rms > SILENCE
      if (loud) {
        spoke = true
        quietSince = 0
      } else if (spoke && !quietSince) quietSince = Date.now()
      // (Before speaking: only the last second is kept, so the start of what's said isn't cut.)
      chunks.push(data)
      if (!spoke) while (chunks.length > 4) chunks.shift()
      onLevel(Math.min(1, rms * 8), spoke)
      if ((spoke && quietSince && Date.now() - quietSince > PAUSE_MS) || Date.now() - started > MAX_MS) finish(true)
    }
    source.connect(proc)
    proc.connect(ctx.destination)
  })
}

/** An answer as it's said: no code, no Markdown, the first few sentences. */
export function forSpeech(text: string, max = 420): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' (code) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s{0,3}#+\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~|>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain.length <= max) return plain
  const cut = plain.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '))
  return `${end > max * 0.4 ? cut.slice(0, end + 1) : cut}… The rest is on screen.`
}

/** Says it out loud (the system's voice); resolves when it's done, or stopped. */
export function speak(text: string, abort: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window) || !text) return resolve()
    const u = new SpeechSynthesisUtterance(text)
    u.rate = 1.05
    const done = (): void => {
      abort.removeEventListener('abort', stop)
      resolve()
    }
    const stop = (): void => {
      window.speechSynthesis.cancel()
      done()
    }
    u.onend = done
    u.onerror = done
    abort.addEventListener('abort', stop)
    window.speechSynthesis.speak(u)
  })
}

const YES = /^(yes|yeah|yep|sure|ok(ay)?|go( ahead)?|approve|do it)\b/i
const NO = /^(no|nope|don'?t|deny|stop)\b/i
const END = /\b(stop|end|exit|quit) voice mode\b|^(goodbye|bye)\b/i

/** What the agent said last, after `since` (its conversation's newest answer). */
async function lastAnswer(taskId: string, since: number): Promise<string | null> {
  const conv = await window.api.agents.conversation(taskId).catch(() => null)
  const items = conv?.items ?? []
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'assistant' && it.at >= since - 2000) return it.text
    if (it.kind === 'user' && it.at < since - 2000) break
  }
  return null
}

/**
 * Runs voice mode for a task while `on`: the loop above. `send` sends a message (queued while the agent
 * works); `get` reads the task now.
 */
export function useVoiceMode(
  on: boolean,
  opts: { taskId: string; model: string; language: string; get: () => Task | undefined; send: (text: string) => void; dispatch: (a: Action) => void; stop: () => void; toast: (t: string) => void }
): { phase: VoiceModePhase; level: number; heard: string } {
  const [phase, setPhase] = useState<VoiceModePhase>('off')
  const [level, setLevel] = useState(0)
  const [heard, setHeard] = useState('')
  const ref = useRef(opts)
  ref.current = opts
  useEffect(() => {
    if (!on) {
      setPhase('off')
      return
    }
    const ac = new AbortController()
    const sig = ac.signal
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const hear = async (): Promise<string | null> => {
      setPhase('listening')
      const audio = await listenOnce((l, speaking) => {
        setLevel(l)
        if (speaking) setPhase('hearing')
      }, sig)
      setLevel(0)
      if (!audio || sig.aborted) return null
      setPhase('sending')
      return transcribeAudio(ref.current.model, ref.current.language, audio)
    }
    void (async () => {
      try {
        await speak('Voice mode. I’m listening.', sig)
        while (!sig.aborted) {
          const t = ref.current.get()
          // It's asking for an approval: read out, answered by voice.
          if (t?.st === 'waiting' && t.askKind === 'permission') {
            setPhase('speaking')
            await speak(`It asks: ${t.ask ?? 'may it go ahead'}. Say yes or no.`, sig)
            const said = await hear()
            if (sig.aborted) break
            if (said && END.test(said)) break
            if (said && YES.test(said)) ref.current.dispatch({ type: 'ANSWER_TASK', taskId: t.id, answer: 'yes' })
            else if (said && NO.test(said)) ref.current.dispatch({ type: 'ANSWER_TASK', taskId: t.id, answer: 'no' })
            await wait(1200)
            continue
          }
          const said = await hear()
          if (sig.aborted) break
          if (!said) continue
          setHeard(said)
          if (END.test(said)) break
          const sentAt = Date.now()
          ref.current.send(said)
          // Its turn: once it has started, until it ends (or asks).
          setPhase('waiting')
          let started = false
          for (let i = 0; i < 1800 && !sig.aborted; i++) {
            await wait(500)
            const cur = ref.current.get()
            if (cur?.st === 'working') started = true
            else if (started || i > 20) break
          }
          if (sig.aborted) break
          const cur = ref.current.get()
          if (cur?.st === 'waiting' && cur.askKind === 'permission') continue
          const answer = await lastAnswer(ref.current.taskId, sentAt)
          if (answer && !sig.aborted) {
            setPhase('speaking')
            await speak(forSpeech(answer), sig)
          }
        }
      } catch (err) {
        ref.current.toast(`Voice mode: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        if (!sig.aborted) ref.current.stop()
      }
    })()
    return () => {
      ac.abort()
      window.speechSynthesis?.cancel()
    }
  }, [on])
  return { phase, level, heard }
}
