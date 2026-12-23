import type { Host } from '@flugpost/core'
import nodemailer from 'nodemailer'

/** `url` is an address such as smtps://name:password@mail.example.org. */
export function createMailer(
  url: string | undefined,
  from = 'Flugpost <flugpost@localhost>',
): Host['sendMail'] {
  if (!url) return undefined
  const transport = nodemailer.createTransport(url)
  return async (to, { subject, text, html }) => {
    await transport.sendMail({ from, to, subject, text, html })
  }
}
