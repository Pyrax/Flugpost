import { sayInParts, setVoice } from '@flugpost/app/speech'
import { showPlaying } from './media-keys.ts'
import { isTouch } from './platform.ts'
import { shell } from './shell.ts'

/** Browsers load their voices late, and some systems have none at all. */
const voices = () =>
  new Promise<SpeechSynthesisVoice[]>((resolve) => {
    const list = speechSynthesis.getVoices()
    if (list.length > 0) return resolve(list)
    const done = () => resolve(speechSynthesis.getVoices())
    speechSynthesis.addEventListener('voiceschanged', done, { once: true })
    setTimeout(done, 1500)
  })

const languageOf = (code: string) => code.toLowerCase().split(/[-_]/)[0]

/**
 * A voice of this language. One on the device comes first, because the others of a browser send every word to Google or
 * Microsoft. After that, the one of the person's own region does.
 */
function choose(list: SpeechSynthesisVoice[], lang: string) {
  const own = navigator.languages.find((code) => languageOf(code) === languageOf(lang)) ?? lang
  const score = (voice: SpeechSynthesisVoice) =>
    (voice.localService ? 4 : 0) +
    (voice.lang.replace('_', '-') === own ? 2 : 0) +
    (voice.default ? 1 : 0)
  return list
    .filter((voice) => languageOf(voice.lang) === languageOf(lang))
    .sort((a, b) => score(b) - score(a))[0]
}

async function say(text: string, lang = navigator.language, rate: number): Promise<boolean> {
  const voice = choose(await voices(), lang)
  if (!voice) return false
  return new Promise((resolve) => {
    const words = new SpeechSynthesisUtterance(text)
    words.voice = voice
    words.lang = voice.lang
    words.rate = rate
    words.onend = () => resolve(true)
    words.onerror = ({ error }) => resolve(error === 'interrupted' || error === 'canceled')
    speechSynthesis.speak(words)
  })
}

/** An iPhone begins to speak in a tap, and after that whenever it is asked to. */
const wake = () => speechSynthesis.speak(new SpeechSynthesisUtterance(''))

if ('speechSynthesis' in window)
  setVoice({ ...sayInParts(say, () => speechSynthesis.cancel()), wake })
if (!shell && !isTouch() && 'mediaSession' in navigator) showPlaying()
