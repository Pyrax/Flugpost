import { t } from '@flugpost/app/language'
import { setConnection } from '@flugpost/app/pictures'
import { type Heard, pause, sayInParts, setVoice, type Voice } from '@flugpost/app/speech'
import { giveTime, toast } from '@flugpost/app/toast'
import { isMail } from '@flugpost/core/mail/privacy'
import { type Platform, setPlatform } from '../app/platform.ts'
import { isIphone } from '../app/shell.ts'
import { damage } from './damage.ts'
import { aboutOf, ask, noteOf } from './phone-native.ts'
import { showPlayers } from './players.ts'

type NoticeState = 'yes' | 'ask' | 'no'
let notices: NoticeState = 'ask'

export const report = (error: unknown) => console.error('Flugpost:', error)

/** Programs on Windows put an invisible sign at the start. A browser takes it away, and JSON does not allow it. */
const sign = /^\ufeff/

const phone: Platform = {
  kind: 'phone',
  async pickFolder() {
    return (await ask<string | null>('pick_folder')) ?? undefined
  },
  // "content://…/tree/primary%3ADocuments%2FVault" is the folder Documents/Vault.
  nameFolder: (address) =>
    decodeURIComponent(address.split('/').at(-1) ?? '')
      .split(':')
      .at(-1) || address,
  files: {
    save: (name, text) => ask('save_file', { name, text }),
    pick: async (several) =>
      (await ask<{ name: string; text: string }[]>('pick_files', { several })).map((file) => ({
        ...file,
        text: file.text.replace(sign, ''),
      })),
    take: async () => (await ask<string | null>('take_file'))?.replace(sign, ''),
  },
  openLink: (address) =>
    void ask<boolean>('open_link', { address }).then((isOpen) => {
      if (!isOpen) toast(t('No app on this phone can open this.'), { tone: 'error' })
    }, report),
  // Whoever tells about news in the background waits until the phone has it.
  notify: (notice, path) => ask<void>('note', noteOf(notice, path)).catch(report),
  keepTold: (notice) => ask<boolean>('note_told', { about: aboutOf(notice) }).catch(() => false),
  noticeState: () => notices,
  async renewNoticeState() {
    notices = await ask('may_note')
  },
  async mayNotify() {
    notices = await ask('ask_to_note')
    return notices === 'yes'
  },
  openNoticeSettings: () => void ask('note_settings').catch(report),
  rescue: damage.ask,
}

/** Which text Android reads, so that nothing it says about an earlier one counts. */
let reading = 0
let hear: ((news: Heard) => void) | undefined

/** The web view has no voices of its own, but Android does. It goes on while the page sleeps, see Voice.kt. */
const voice: Voice = {
  read({ place, title: subject, parts, at, lang = '' }, rate, tell) {
    const id = ++reading
    hear = tell
    // The lock screen and the display of a car show this to everyone.
    const title = isMail(place.article ?? '') ? t('Email') : subject
    ask('read_aloud', { id, title, parts, at, lang, rate }).catch(() => tell('silent'))
  },
  pace: (rate) => void ask('pace', { rate }).catch(report),
  sleep: (at) => void ask('sleep', { after: at && Math.max(1, at - Date.now()) }).catch(report),
  pause: () => void ask('rest').catch(report),
  stop: () => void ask('hush').catch(report),
}

function listenToAndroid({ detail }: CustomEvent<string>) {
  const { id, at, state } = JSON.parse(detail) as { id: number; at: number; state: string }
  if (id !== reading) return
  if (state === 'over' || state === 'silent') hear?.(state)
  else hear?.({ at, isPaused: state === 'paused' })
}

/** The way of browsers to pass something on to other apps, which the web view of Android does not have. */
const share: Navigator['share'] = ({ title, text, url } = {}) =>
  ask('share', { text: [title, text, url].filter(Boolean).join('\n') })

/** Android has a setting for people who need more time. They can only change it while the app is out of sight. */
function followPatience(): void {
  const look = () => {
    if (document.hidden) return
    // Without an answer, messages stay as long as everywhere else.
    void ask<[text: number, button: number]>('patience').then(
      (times) => giveTime(...times),
      () => {},
    )
  }
  look()
  document.addEventListener('visibilitychange', look)
}

const iphone: Platform = {
  ...phone,
  // "<id>/Vault", see Folders.swift.
  nameFolder: (address) => address.slice(address.indexOf('/') + 1),
  copy: (text) => ask('copy', { text }),
  // No server can reach it while the app is closed.
  keepTold: undefined,
}

/** An iPhone tells its page nothing about the network, but it tells the app. */
function watchNetwork(): void {
  const network = Object.assign(new EventTarget(), { type: 'unknown' })
  const change = (type: string) => {
    network.type = type
    network.dispatchEvent(new Event('change'))
  }
  setConnection(network)
  addEventListener('network', (event) => change((event as CustomEvent<string>).detail))
  void ask<string>('network').then(change, report)
}

/** The voice of the page itself is silent when the screen is dark, and this one is not, see Voice.swift. */
const iphoneVoice = sayInParts(
  (text, lang = '', rate) => ask<boolean>('say', { text, lang, rate }),
  () => void ask('hush').catch(report),
)

/** What the page can do in the app on a phone. */
export function startPhone(): void {
  setPlatform(isIphone ? iphone : phone)
  setVoice(isIphone ? iphoneVoice : voice)
  void phone.renewNoticeState?.().catch(report)
  if (!isIphone) {
    addEventListener('voice', (event) => listenToAndroid(event as CustomEvent<string>))
    Object.assign(navigator, { share })
    showPlayers(report)
    followPatience()
    return
  }
  // A page that iOS had to load again reads nothing aloud yet, but the app may still do.
  iphoneVoice.stop()
  watchNetwork()
  // Someone calls, for example, or the headphones are gone.
  addEventListener('hush', () => pause(true))
}

/** Where someone wants to go who started the app on an iPhone from a notification or a link. */
export const takePath = () => ask<string>('take_path')

/**
 * An iPhone wakes the hidden app now and then to look for news, and waits until it is done, see Refresh.swift. It may
 * leave only half a minute for it.
 */
export function onWork(work: (isShort: boolean) => Promise<unknown>): void {
  let last = ''
  addEventListener('work', (event) => {
    const { detail } = event as CustomEvent<string>
    // The app repeats the number of a round until the round is over.
    if (detail === last) return
    last = detail
    void work(detail.endsWith('short')).finally(() => {
      // iOS may have stopped this round long ago, and now another one is running.
      if (detail === last) ask('worked').catch(report)
    })
  })
}
