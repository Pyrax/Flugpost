import { expect, test, vi } from 'vitest'
import { createMailer } from '../src/mail.ts'

const mail = { id: 'ab12', subject: 'A', text: 'B', html: '<p>B</p>' }

const { createTransport } = vi.hoisted(() => ({ createTransport: vi.fn() }))
vi.mock('nodemailer', async (original) => {
  const real = (await original<typeof import('nodemailer')>()).default
  createTransport.mockImplementation((url: string) => {
    const transport = real.createTransport(url)
    transport.sendMail = vi.fn(async (message) => message)
    return transport
  })
  return { default: { ...real, createTransport } }
})

const sent = async (url: string, from?: string) => {
  await createMailer(url, from)?.('a@example.org', mail)
  const transport = createTransport.mock.results.at(-1)?.value
  const [{ from: sender, messageId }] = transport.sendMail.mock.calls[0]
  return { options: transport.options, from: sender, messageId }
}

test('reads the address of a mail server the way people write it', async () => {
  const { options, from } = await sent('smtps://me@example.org:ab/c#d?e@mail.example.org')
  expect(options).toMatchObject({
    host: 'mail.example.org',
    secure: true,
    auth: { user: 'me@example.org', pass: 'ab/c#d?e' },
  })
  expect(from).toBe('Flugpost <me@example.org>')
  for (const pass of ['#x1y2', '7/x1y2', 'P@ss#word', 'Zq%7#Lm'])
    expect((await sent(`smtps://me:${pass}@mail.example.org`)).options, pass).toMatchObject({
      host: 'mail.example.org',
      auth: { user: 'me', pass },
    })
  expect((await sent('smtp://localhost:25/?name=a@b.example')).options).toMatchObject({
    host: 'localhost',
    name: 'a@b.example',
  })
  expect((await sent('smtps://me:pw@mail.example.org:587')).options).toMatchObject({
    port: 587,
    secure: false,
    requireTLS: true,
  })
  // A mailbox recognizes a mail that comes twice.
  expect(await sent('smtps://me:pw@mail.example.org', 'News <n@example.org>')).toMatchObject({
    from: 'News <n@example.org>',
    messageId: '<ab12@example.org>',
  })
  expect(createMailer(undefined)).toBeUndefined()
})
