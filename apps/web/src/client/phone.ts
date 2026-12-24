import { setVoice } from '@flugpost/app/speech'
import { type Platform, setPlatform } from '../app/platform.ts'
import { ask } from './phone-native.ts'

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
  openLink: (address) => void ask('open_link', { address }).catch(report),
  notify: ({ id = 'test', title, body, kind }, path = '') =>
    void ask('note', { id, title, body, path, alert: kind === 'alert' }).catch(report),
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
  Object.assign(navigator, { share })
  void phone.renewNoticeState?.().catch(report)
}

/** Android wakes a hidden app now and then to look for news, and waits until it is done, see RefreshJob.kt. */
export const onWork = (work: () => Promise<unknown>) =>
  addEventListener('work', () => {
    void work().finally(() => ask('worked').catch(report))
  })
