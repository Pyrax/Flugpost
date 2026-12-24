import { t } from '@flugpost/app/language'
import { type Heard, setVoice, type Voice } from '@flugpost/app/speech'
import { toast } from '@flugpost/app/toast'
import { isMail } from '@flugpost/core/mail/privacy'
import { type Platform, setPlatform } from '../app/platform.ts'
import { aboutOf, ask, noteOf } from './phone-native.ts'

type NoticeState = 'yes' | 'ask' | 'no'
let notices: NoticeState = 'ask'

export const report = (error: unknown) => console.error('Flugpost:', error)

const save = (name: string, text: string) => ask<void>('save_file', { name, text })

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
    save,
    pick: (several) => ask('pick_files', { several }),
  },
  openLink: (address) =>
    void ask<boolean>('open_link', { address }).then((isOpen) => {
      if (!isOpen) toast(t('No app on this phone can open this.'), { tone: 'error' })
    }, report),
  notify: (notice, path) => void ask('note', noteOf(notice, path)).catch(report),
  keepTold: (notices) => void ask('note_told', { about: notices.flatMap(aboutOf) }).catch(report),
  noticeState: () => notices,
  async renewNoticeState() {
    notices = await ask('may_note')
  },
  async mayNotify() {
    notices = await ask('ask_to_note')
    return notices === 'yes'
  },
  openNoticeSettings: () => void ask('note_settings').catch(report),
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

/** An iPhone lends its voices and its share menu to the page itself. */
const iphone: Platform = {
  kind: 'phone',
  files: { save },
  openLink: phone.openLink,
  // The app stands still as soon as nobody sees it, so it would never have any.
  notify() {},
  noticeState: () => 'never',
  mayNotify: async () => false,
}

/** What the page can do in the app on a phone. */
export function startPhone(isIphone: boolean): void {
  if (isIphone) {
    setPlatform(iphone)
    return
  }
  setPlatform(phone)
  setVoice(voice)
  addEventListener('voice', (event) => listenToAndroid(event as CustomEvent<string>))
  Object.assign(navigator, { share })
  void phone.renewNoticeState?.().catch(report)
}
