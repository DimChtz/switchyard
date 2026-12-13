import { DEFAULT_PREFS } from '@shared/constants'
import type { Prefs, SoundEvent, SoundName } from '@shared/types'

/**
 * Short sounds for what happens while you look elsewhere: an agent finished, it asks you something,
 * something failed, a pull request merged. Made here with Web Audio (no files), quiet and short.
 */

/** A note: when (s, from the start), its pitch (Hz, gliding to `to`), how long it rings, how loud, its wave. */
interface Note {
  at: number
  hz: number
  to?: number
  len: number
  gain: number
  wave?: OscillatorType
}

const RECIPES: Record<Exclude<SoundName, 'off'>, Note[]> = {
  // Two notes up, bright and round: done.
  chime: [
    { at: 0, hz: 659.25, len: 0.5, gain: 0.5 },
    { at: 0.1, hz: 987.77, len: 0.7, gain: 0.45 }
  ],
  // One struck note with an overtone.
  bell: [
    { at: 0, hz: 880, len: 1.1, gain: 0.45 },
    { at: 0, hz: 880 * 2.76, len: 0.45, gain: 0.08 }
  ],
  // A drop in pitch, very short.
  pop: [{ at: 0, hz: 720, to: 260, len: 0.12, gain: 0.6 }],
  // Two quick rising notes.
  blip: [
    { at: 0, hz: 783.99, len: 0.09, gain: 0.35, wave: 'triangle' },
    { at: 0.09, hz: 1046.5, len: 0.14, gain: 0.35, wave: 'triangle' }
  ],
  // Two soft knocks: someone's at the door.
  knock: [
    { at: 0, hz: 210, to: 110, len: 0.11, gain: 0.9 },
    { at: 0.15, hz: 210, to: 110, len: 0.11, gain: 0.8 }
  ],
  // Two notes down, low: something went wrong.
  low: [
    { at: 0, hz: 440, len: 0.22, gain: 0.4, wave: 'triangle' },
    { at: 0.17, hz: 349.23, len: 0.45, gain: 0.4, wave: 'triangle' }
  ],
  // Three notes up: a pull request merged.
  rise: [
    { at: 0, hz: 523.25, len: 0.3, gain: 0.35 },
    { at: 0.09, hz: 659.25, len: 0.3, gain: 0.35 },
    { at: 0.18, hz: 783.99, len: 0.6, gain: 0.4 }
  ]
}

export const SOUND_NAMES: [SoundName, string][] = [
  ['chime', 'Chime'],
  ['bell', 'Bell'],
  ['pop', 'Pop'],
  ['blip', 'Blip'],
  ['knock', 'Knock'],
  ['low', 'Low'],
  ['rise', 'Rise'],
  ['off', 'None']
]

let ctx: AudioContext | null = null

/** Plays a sound at a volume (0-100). */
export function playSound(name: SoundName, volume: number): void {
  if (name === 'off' || volume <= 0) return
  const notes = RECIPES[name]
  if (!notes) return
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const now = ctx.currentTime + 0.02
    const master = ctx.createGain()
    // Perceived loudness: the square of the slider, at most a modest level.
    master.gain.value = Math.pow(Math.min(100, volume) / 100, 2) * 0.35
    master.connect(ctx.destination)
    let end = 0
    for (const n of notes) {
      const osc = ctx.createOscillator()
      const env = ctx.createGain()
      osc.type = n.wave ?? 'sine'
      const t = now + n.at
      osc.frequency.setValueAtTime(n.hz, t)
      if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, t + n.len)
      // A quick attack, then it rings out.
      env.gain.setValueAtTime(0.0001, t)
      env.gain.exponentialRampToValueAtTime(n.gain, t + 0.008)
      env.gain.exponentialRampToValueAtTime(0.0001, t + n.len)
      osc.connect(env).connect(master)
      osc.start(t)
      osc.stop(t + n.len + 0.05)
      end = Math.max(end, n.at + n.len)
    }
    setTimeout(() => master.disconnect(), (end + 0.3) * 1000)
  } catch {
    // No audio device: nothing to play.
  }
}

/** The sound chosen for each event (unset: the usual one). */
export function soundsOf(prefs: Prefs): Record<SoundEvent, SoundName> {
  return { ...DEFAULT_PREFS.sounds, ...(prefs.sounds ?? {}) } as Record<SoundEvent, SoundName>
}

// Several things at once (three agents finishing together) make one sound, not a chord.
let lastAt = 0
const GAP_MS = 1200

/** Plays the sound for something that happened, if sounds are on (and Switchyard isn't in front, when so set). */
export function soundFor(event: SoundEvent, prefs: Prefs): void {
  if (!prefs.sound) return
  if (prefs.soundWhen === 'away' && document.hasFocus()) return
  const now = Date.now()
  if (now - lastAt < GAP_MS) return
  const name = soundsOf(prefs)[event]
  if (name === 'off') return
  lastAt = now
  playSound(name, prefs.soundVolume ?? DEFAULT_PREFS.soundVolume)
}
