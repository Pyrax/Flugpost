import { createECDH, randomBytes } from 'node:crypto'
import { createEngine, type Host } from '@flugpost/core'
import { openNodeDb } from '@flugpost/core/sqlite-node'
import { expect, it } from 'vitest'
import { createFetch } from '../src/network.ts'
import { createPush } from '../src/push.ts'

const receiver = createECDH('prime256v1')
const keys = {
  p256dh: receiver.generateKeys().toString('base64url'),
  auth: randomBytes(16).toString('base64url'),
}
const phone = { endpoint: 'https://push.example/up1', keys }

async function open(fetch: Host['fetch']) {
  const db = openNodeDb(':memory:')
  const http = async () => {
    throw new Error('No network in this test')
  }
  await createEngine({ db, http, host: { kind: 'server', fetch } })
  return createPush(db, fetch, 'https://news.example.org')
}

it('sends only what a push service may see', async () => {
  const requests: { url: string; init?: RequestInit }[] = []
  const { send } = await open(async (url, init) => {
    requests.push({ url, init })
    return new Response(null, { status: 201 })
  })
  expect(await send(phone, JSON.stringify({ title: 'A secret title' }), true)).toBe(true)
  const [{ url, init } = { url: '' }] = requests
  expect(url).toBe(phone.endpoint)
  const headers = init?.headers as Record<string, string>
  expect(headers).toMatchObject({ Urgency: 'high', 'Content-Encoding': 'aes128gcm' })
  const token = headers.Authorization?.match(/t=[^.]+\.([^.]+)/)?.[1] ?? ''
  expect(JSON.parse(Buffer.from(token, 'base64url').toString())).toEqual({
    aud: 'https://push.example',
    exp: expect.any(Number),
    sub: 'https://news.example.org',
  })
  const seen = JSON.stringify([headers, Buffer.from(init?.body as Uint8Array).toString('latin1')])
  expect(seen).not.toContain('secret')
})

it('knows whether a message arrived, will arrive later or never', async () => {
  let status = 201
  const { send } = await open(async () => new Response('Why', { status }))
  const answers: unknown[] = []
  for (status of [200, 404, 410, 403, 429, 507])
    answers.push(await send(phone, '{}').catch(({ message }) => message))
  expect(answers).toEqual([
    true,
    false,
    false,
    'The push service answered with error 403.',
    'The push service answered with error 429.',
    'The push service answered with error 507.',
  ])
})

it('says why it does not go into its own network', async () => {
  const { send } = await open(createFetch([]))
  const home = { endpoint: 'https://192.168.1.20/up1', keys }
  await expect(send(home, '{}')).rejects.toThrow('FLUGPOST_ALLOW_PRIVATE_NETWORK=192.168.1.20')
})
