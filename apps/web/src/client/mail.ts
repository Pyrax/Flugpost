import type { Host } from '@flugpost/core'

type Invoke = (command: string, args: { wish: object }) => Promise<unknown>

/** Opens lines to mail servers on the native side, see apps/desktop/src-tauri/src/mail.rs. */
export const mailOver =
  (invoke: Invoke): NonNullable<Host['openMail']> =>
  async (server) => {
    const ask = async (wish: object) =>
      new Uint8Array((await invoke('mail', { wish })) as ArrayBuffer)
    const line = Number(new TextDecoder().decode(await ask({ open: server })))
    let text = ''
    return {
      // It goes along with the next question, because each of them takes a phone longer than its answer.
      async send(more) {
        text += more
      },
      receive() {
        const talk = { line, text }
        text = ''
        return ask({ talk })
      },
      close: () => void ask({ close: { line } }).catch(() => {}),
    }
  }
