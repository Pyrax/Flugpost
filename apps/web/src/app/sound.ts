import { setPlayer } from '@flugpost/app/feedback'
import type { ThemeId } from '@flugpost/themes'
import type { Recipe, SoundName } from '@flugpost/themes/sounds'

let audio: AudioContext | undefined
let room: ConvolverNode | undefined
let noise: AudioBuffer | undefined
let rest: ReturnType<typeof setTimeout> | undefined
let settings: { theme: ThemeId; on: boolean; volume: number } = {
  theme: 'airship',
  on: false,
  volume: 0.5,
}

/** Browsers are silent until the first click or key, so the app starts without the sounds and gets them after that. */
const find = async (theme: ThemeId, name: SoundName) =>
  (await import('@flugpost/themes/sounds')).sounds[theme][name]

export const tuneSound = (next: typeof settings) => {
  settings = next
  // They are here before the first one is heard.
  if (next.on) void find(next.theme, 'move').catch(() => {})
}

/** Browsers allow sound only after a first click or key. */
export const canPlay = () => navigator.userActivation?.hasBeenActive ?? true
export const isHeard = () => settings.on && settings.volume > 0 && canPlay()

function start(): AudioContext | undefined {
  if (audio) return audio
  // Nothing is set up before it can be heard.
  if (!canPlay()) return undefined
  audio = new AudioContext()
  noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate)
  const samples = noise.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  room = audio.createConvolver()
  room.connect(audio.destination)
  // This takes longer than all the rest, so the first sound goes without an echo and nobody has to wait.
  setTimeout(addEcho, 700, audio, room)
  return audio
}

/** The echo of a large room is noise that fades out. */
function addEcho(audio: AudioContext, room: ConvolverNode): void {
  const echo = audio.createBuffer(2, audio.sampleRate * 1.6, audio.sampleRate)
  for (const channel of [0, 1]) {
    const data = echo.getChannelData(channel)
    for (let i = 0; i < data.length; i++)
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3.2
  }
  room.buffer = echo
}

function perform({ tones, room: wet = 0 }: Recipe, volume: number): void {
  const context = start()
  if (!context) return
  void context.resume()
  // Otherwise it plays silence for as long as the app is there, and never lets the loudspeakers and the processor rest.
  clearTimeout(rest)
  rest = setTimeout(() => void context.suspend(), 10_000)
  const out = context.createGain()
  out.gain.value = volume
  out.connect(context.destination)
  if (room && wet > 0) {
    const send = context.createGain()
    send.gain.value = wet * 0.5
    out.connect(send)
    send.connect(room)
  }
  const now = context.currentTime + 0.01
  for (const { wave, at = 0, length, from, to = from, gain, attack = 4 } of tones) {
    const begin = now + at / 1000
    const end = begin + length / 1000
    const level = context.createGain()
    level.gain.setValueAtTime(0.0001, begin)
    level.gain.exponentialRampToValueAtTime(gain, begin + Math.min(attack, length / 2) / 1000)
    level.gain.exponentialRampToValueAtTime(0.0001, end)
    level.connect(out)
    if (wave === 'noise') {
      const source = context.createBufferSource()
      source.buffer = noise ?? null
      source.loop = true
      const band = context.createBiquadFilter()
      band.type = 'bandpass'
      band.Q.value = 0.9
      band.frequency.setValueAtTime(from, begin)
      band.frequency.exponentialRampToValueAtTime(to, end)
      source.connect(band).connect(level)
      source.start(begin)
      source.stop(end)
    } else {
      const source = context.createOscillator()
      source.type = wave
      source.frequency.setValueAtTime(from, begin)
      source.frequency.exponentialRampToValueAtTime(to, end)
      source.connect(level)
      source.start(begin)
      source.stop(end)
    }
  }
}

export function play(name: SoundName): void {
  if (!settings.on || settings.volume === 0) return
  find(settings.theme, name)
    .then((sound) => perform(sound, settings.volume))
    // A device without an audio output is no reason to stop.
    .catch(() => {})
}

/** Plays a sound of a theme that is not chosen yet, for the settings. */
export const preview = async (theme: ThemeId, name: SoundName = 'news') =>
  perform(await find(theme, name), settings.volume || 0.5)

setPlayer(play)
