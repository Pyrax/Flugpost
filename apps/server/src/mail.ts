import type { Host } from '@flugpost/core'
import nodemailer from 'nodemailer'

/** Mends what people write in SMTP_URL: signs such as /, # or % in the password, and smtps for a port that begins without encryption. */
const mended = (url: string) => {
  const started = url.replace(/^smtps(:.*:587)\/?$/i, 'smtp$1/?requireTLS=true')
  // An @ after the first of these signs means that the password goes on there. Options such as /?name= are no password.
  const isWhole =
    URL.canParse(started) && !/^smtps?:\/\/[^/?#]*(?!\/?\?[\w.]+=)[/?#].*@/i.test(started)
  return isWhole
    ? started
    : started.replace(
        /^(smtps?:\/\/)(.*)@/i,
        (_, start: string, login: string) =>
          `${start}${login.replace(/[/?#]|%(?![\da-f]{2})/gi, encodeURIComponent)}@`,
      )
}

/** `url` is an address such as smtps://name:password@mail.example.org. */
export function createMailer(url: string | undefined, from?: string): Host['sendMail'] {
  if (!url) return undefined
  const transport = nodemailer.createTransport(mended(url))
  // Many mail servers only send for the address of the account.
  const user = transport.options.auth?.user
  const sender = from || `Flugpost <${user?.includes('@') ? user : 'flugpost@localhost'}>`
  const domain = /@([\w.-]+)>?\s*$/.exec(sender)?.[1] ?? 'flugpost.invalid'
  return async (to, { id, ...mail }) => {
    await transport.sendMail({ from: sender, to, messageId: `<${id}@${domain}>`, ...mail })
  }
}
