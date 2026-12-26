import type { ThemeId } from './index.ts'

/** Sounds are small recipes for WebAudio instead of recordings, so a theme costs no download. */
interface Tone {
  wave: 'sine' | 'triangle' | 'square' | 'sawtooth' | 'noise'
  /** Start in milliseconds. */
  at?: number
  /** Length in milliseconds, including the fade. */
  length: number
  /** Pitch in hertz. For noise it is the center of the band. */
  from: number
  to?: number
  /** Loudness between 0 and 1. */
  gain: number
  /** Milliseconds until full loudness. */
  attack?: number
}
/** `room` is the share of the sound that echoes, between 0 and 1. */
export interface Recipe {
  tones: Tone[]
  room?: number
}

/** move: another screen. open: an article. save: a bookmark. done: marked as read. news, alert: something arrived. */
export type SoundName = 'move' | 'open' | 'save' | 'done' | 'news' | 'alert' | 'error'

const tone = (
  wave: Tone['wave'],
  from: number,
  length: number,
  gain: number,
  more: Partial<Tone> = {},
): Tone => ({ wave, from, length, gain, ...more })

type Set = Record<SoundName, Recipe>

/** Cabin chimes and moving air. */
const altitude: Set = {
  move: { tones: [tone('noise', 900, 180, 0.1, { to: 1600, attack: 70 })], room: 0.2 },
  open: {
    tones: [
      tone('noise', 700, 260, 0.1, { to: 1900, attack: 110 }),
      tone('sine', 587, 240, 0.1, { at: 60, attack: 20 }),
    ],
    room: 0.3,
  },
  save: {
    tones: [tone('sine', 659, 320, 0.22), tone('sine', 880, 420, 0.18, { at: 90 })],
    room: 0.4,
  },
  done: { tones: [tone('sine', 523, 140, 0.14)], room: 0.2 },
  news: {
    tones: [tone('sine', 784, 700, 0.26), tone('sine', 622, 900, 0.24, { at: 320 })],
    room: 0.5,
  },
  alert: {
    tones: [
      tone('sine', 988, 420, 0.3),
      tone('sine', 784, 420, 0.3, { at: 260 }),
      tone('sine', 988, 700, 0.3, { at: 520 }),
    ],
    room: 0.5,
  },
  error: { tones: [tone('sine', 330, 260, 0.24, { to: 247 })], room: 0.2 },
}

/** Relays, neon tubes and cheap speakers. */
const nightMarket: Set = {
  move: { tones: [tone('square', 1480, 22, 0.07), tone('noise', 5200, 30, 0.08)] },
  open: {
    tones: [
      tone('sawtooth', 110, 130, 0.12, { to: 220 }),
      tone('square', 1760, 36, 0.06, { at: 70 }),
      tone('noise', 6400, 60, 0.06, { at: 70 }),
    ],
    room: 0.12,
  },
  save: {
    tones: [tone('square', 880, 60, 0.08), tone('square', 1320, 110, 0.08, { at: 60 })],
    room: 0.2,
  },
  done: { tones: [tone('square', 660, 28, 0.07)] },
  news: {
    tones: [
      tone('square', 988, 70, 0.08),
      tone('square', 1175, 70, 0.08, { at: 90 }),
      tone('triangle', 1480, 360, 0.2, { at: 180 }),
    ],
    room: 0.3,
  },
  alert: {
    tones: [0, 150, 300].flatMap((at) => [
      tone('sawtooth', 740, 90, 0.12, { at }),
      tone('square', 1480, 90, 0.05, { at }),
    ]),
    room: 0.2,
  },
  error: { tones: [tone('sawtooth', 140, 240, 0.16, { to: 90 }), tone('noise', 2400, 120, 0.08)] },
}

/** Wind on canvas, winches and a distant horn. */
const airship: Set = {
  move: { tones: [tone('noise', 320, 260, 0.16, { to: 520, attack: 90 })], room: 0.25 },
  open: {
    tones: [
      tone('triangle', 147, 380, 0.24, { to: 165, attack: 60 }),
      tone('noise', 420, 380, 0.12, { attack: 120 }),
    ],
    room: 0.35,
  },
  save: {
    tones: [tone('triangle', 294, 180, 0.2), tone('triangle', 440, 320, 0.18, { at: 110 })],
    room: 0.3,
  },
  done: { tones: [tone('triangle', 220, 120, 0.2, { to: 196 })], room: 0.15 },
  news: {
    tones: [
      tone('triangle', 196, 900, 0.26, { attack: 120 }),
      tone('triangle', 294, 900, 0.18, { at: 40, attack: 160 }),
    ],
    room: 0.6,
  },
  alert: {
    tones: [
      tone('sawtooth', 147, 420, 0.12, { attack: 50 }),
      tone('triangle', 294, 420, 0.24, { attack: 50 }),
      tone('sawtooth', 147, 700, 0.12, { at: 520, attack: 50 }),
      tone('triangle', 294, 700, 0.24, { at: 520, attack: 50 }),
    ],
    room: 0.5,
  },
  error: { tones: [tone('triangle', 175, 360, 0.26, { to: 117 })], room: 0.25 },
}

/** Pings that come back from far away. */
const station: Set = {
  move: { tones: [tone('sine', 1320, 40, 0.1)], room: 0.35 },
  open: {
    tones: [tone('sine', 440, 220, 0.16, { to: 660 }), tone('sine', 1760, 60, 0.06, { at: 140 })],
    room: 0.5,
  },
  save: {
    tones: [tone('sine', 880, 90, 0.16), tone('sine', 1760, 240, 0.1, { at: 80 })],
    room: 0.6,
  },
  done: { tones: [tone('sine', 990, 50, 0.12, { to: 660 })], room: 0.3 },
  news: { tones: [tone('sine', 1175, 900, 0.24, { to: 1165 })], room: 0.8 },
  alert: {
    tones: [
      tone('sine', 1175, 260, 0.28),
      tone('sine', 1175, 260, 0.28, { at: 300 }),
      tone('sine', 1568, 700, 0.24, { at: 600 }),
    ],
    room: 0.6,
  },
  error: {
    tones: [tone('sine', 311, 160, 0.22), tone('sine', 233, 300, 0.22, { at: 150 })],
    room: 0.4,
  },
}

/** Steps and doors in a very large hall. */
const archive: Set = {
  move: {
    tones: [tone('sine', 96, 110, 0.4, { to: 62 }), tone('noise', 1800, 24, 0.07)],
    room: 0.6,
  },
  open: {
    tones: [
      tone('sine', 82, 260, 0.42, { to: 55 }),
      tone('noise', 520, 420, 0.1, { at: 40, to: 1200, attack: 160 }),
    ],
    room: 0.8,
  },
  save: {
    tones: [tone('sine', 392, 120, 0.2), tone('sine', 98, 200, 0.34, { to: 70 })],
    room: 0.7,
  },
  done: { tones: [tone('sine', 130, 90, 0.36, { to: 92 })], room: 0.5 },
  news: {
    tones: [
      tone('sine', 262, 900, 0.22, { attack: 60 }),
      tone('sine', 392, 1000, 0.16, { at: 120, attack: 90 }),
    ],
    room: 0.9,
  },
  alert: {
    tones: [
      tone('sine', 392, 500, 0.28),
      tone('sine', 370, 800, 0.28, { at: 340 }),
      tone('sine', 98, 700, 0.36, { at: 340, to: 65 }),
    ],
    room: 0.8,
  },
  error: { tones: [tone('sine', 110, 320, 0.44, { to: 55 })], room: 0.6 },
}

/** Small switches, and a clean tone of the speaker on the board. */
const circuit: Set = {
  move: { tones: [tone('noise', 3400, 14, 0.12), tone('sine', 2100, 26, 0.07, { at: 8 })] },
  open: {
    tones: [
      tone('noise', 2600, 16, 0.12),
      tone('triangle', 523, 90, 0.14, { at: 12 }),
      tone('triangle', 1047, 150, 0.11, { at: 70 }),
    ],
    room: 0.12,
  },
  save: {
    tones: [tone('triangle', 784, 80, 0.16), tone('triangle', 1175, 200, 0.15, { at: 75 })],
    room: 0.18,
  },
  done: {
    tones: [tone('noise', 3000, 12, 0.1), tone('triangle', 659, 60, 0.13, { at: 6 })],
  },
  news: {
    tones: [659, 988, 1319].map((from, at) => tone('triangle', from, 260, 0.17, { at: at * 95 })),
    room: 0.25,
  },
  alert: {
    tones: [0, 210].flatMap((at) => [
      tone('triangle', 1319, 90, 0.24, { at }),
      tone('triangle', 1760, 110, 0.22, { at: at + 90 }),
    ]),
    room: 0.2,
  },
  error: {
    tones: [tone('triangle', 294, 130, 0.24), tone('triangle', 196, 240, 0.24, { at: 140 })],
  },
}

/** The time signal of a radio station: short pips, and a long one for what has arrived. */
const globe: Set = {
  move: { tones: [tone('noise', 1200, 150, 0.08, { to: 2100, attack: 60 })], room: 0.25 },
  open: {
    tones: [
      tone('noise', 800, 240, 0.08, { to: 2200, attack: 100 }),
      tone('sine', 1000, 90, 0.08, { at: 70, attack: 6 }),
    ],
    room: 0.3,
  },
  save: {
    tones: [
      tone('sine', 1000, 90, 0.16, { attack: 6 }),
      tone('sine', 1500, 220, 0.12, { at: 110 }),
    ],
    room: 0.35,
  },
  done: { tones: [tone('sine', 1000, 80, 0.12, { attack: 6 })], room: 0.2 },
  news: {
    tones: [
      tone('sine', 1000, 100, 0.18, { attack: 6 }),
      tone('sine', 1000, 520, 0.2, { at: 300, attack: 6 }),
    ],
    room: 0.45,
  },
  alert: {
    tones: [
      tone('sine', 1000, 100, 0.26, { attack: 6 }),
      tone('sine', 1000, 100, 0.26, { at: 260, attack: 6 }),
      tone('sine', 1000, 100, 0.26, { at: 520, attack: 6 }),
      tone('sine', 1000, 620, 0.28, { at: 780, attack: 6 }),
    ],
    room: 0.4,
  },
  error: { tones: [tone('sine', 420, 300, 0.2, { to: 300, attack: 8 })], room: 0.25 },
}

/** Relays and heavy doors in an empty hall, and the beep of a machine that wants something. */
const dataCenter: Set = {
  move: {
    tones: [tone('noise', 2300, 16, 0.14), tone('sine', 74, 90, 0.3, { to: 58 })],
    room: 0.4,
  },
  open: {
    tones: [
      tone('noise', 1900, 18, 0.14),
      tone('sine', 66, 420, 0.4, { at: 20, to: 44, attack: 30 }),
      tone('noise', 240, 520, 0.09, { at: 40, to: 620, attack: 200 }),
    ],
    room: 0.8,
  },
  save: {
    tones: [tone('noise', 2600, 14, 0.12), tone('sine', 880, 90, 0.15, { at: 30 })],
    room: 0.6,
  },
  done: {
    tones: [tone('noise', 1700, 20, 0.14), tone('sine', 98, 80, 0.26, { to: 74 })],
    room: 0.4,
  },
  news: {
    tones: [tone('sine', 740, 130, 0.17), tone('sine', 740, 620, 0.15, { at: 260, to: 734 })],
    room: 0.9,
  },
  alert: {
    tones: [0, 420, 840].flatMap((at) => [
      tone('triangle', 466, 300, 0.24, { at, attack: 20 }),
      tone('sine', 58, 340, 0.36, { at, to: 46 }),
    ]),
    room: 0.9,
  },
  error: {
    tones: [
      tone('sawtooth', 104, 200, 0.12, { to: 98 }),
      tone('sine', 62, 460, 0.42, { at: 90, to: 40 }),
    ],
    room: 0.7,
  },
}

export const sounds: Record<ThemeId, Set> = {
  altitude,
  'night-market': nightMarket,
  airship,
  station,
  archive,
  circuit,
  'data-center': dataCenter,
  globe,
}
