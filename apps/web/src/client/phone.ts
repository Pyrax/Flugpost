import { setVoice } from '@flugpost/app/speech'
import { type Platform, setPlatform } from '../app/platform.ts'
import { ask } from './phone-native.ts'

type NoticeState = 'yes' | 'ask' | 'no'
let notices: NoticeState = 'ask'

const report = (error: unknown) => console.error('Flugpost:', error)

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
    pick: (several) => ask('pick_files', { several }),
  },
  openLink: (address) => void ask('open_link', { address }).catch(report),
  notify: (title, body, path = '', isAlert = false) =>
    void ask('note', { id: path || title, title, body, path, alert: isAlert }).catch(report),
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

/** The web view has no voices of its own, but Android does. */
const voice = {
  say: (text: string, lang = '', rate: number) => ask<boolean>('say', { text, lang, rate }),
  stop: () => void ask('hush').catch(report),
}

/** The way of browsers to pass something on to other apps, which the web view of Android does not have. */
const share: Navigator['share'] = ({ title, url } = {}) =>
  ask('share', { text: [title, url].filter(Boolean).join('\n') })

/** What the page can do in the app on Android. */
export function startPhone(): void {
  setPlatform(phone)
  setVoice(voice)
  Object.assign(navigator, { share })
  void phone.renewNoticeState?.().catch(report)
}
