import { toasts } from '@flugpost/app/toast'
import type { Client } from '@flugpost/core'
import { expect, test, vi } from 'vitest'
import { renew, waiting } from '../src/plugins/ours.ts'

vi.mock('../src/plugins/enabled.ts', () => ({ showPlugins: () => undefined }))

test('only a new version that wants to do more waits for the person', async () => {
  const card = (id: string) => ({ id, name: id.toUpperCase(), version: '2', main: `${id}.js` })
  vi.stubGlobal('fetch', async (file: string) => {
    const [id = '', kind] = file.replace('./plugins/', '').split('.')
    // The connection breaks off in the middle of this one.
    if (file === './plugins/cite.js') return Response.error()
    return new Response(kind === 'json' ? JSON.stringify(card(id)) : 'go()')
  })
  const asked: string[] = []
  const call = async (_: string, { source }: { source: string }) => {
    asked.push(source)
    return { isWaiting: source.includes('"repositories"') }
  }
  const old = ['cite', 'repositories', 'units'].map((id) => ({ id, name: id }))
  await renew({ call } as unknown as Client, old)
  expect(asked.map((source) => JSON.parse(source))).toEqual(
    ['repositories', 'units'].map((id) => ({
      ...{ id, name: id.toUpperCase(), version: '2', code: 'go()' },
    })),
  )
  expect(waiting.get()).toEqual(['repositories'])
  expect(toasts.get().map(({ text }) => text)).toEqual([
    'The new version of repositories wants to do more than before.',
  ])
})
