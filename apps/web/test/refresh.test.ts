import { ClientContext, queries } from '@flugpost/app/data'
import { useRefresh } from '@flugpost/app/lists'
import { toasts } from '@flugpost/app/toast'
import type { Client, Output } from '@flugpost/core'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

type Answer = Partial<Output<'feeds.refresh'>>

let offered = 0
let refresh: () => Promise<void>
function Page() {
  refresh = useRefresh(undefined, undefined, () => offered)
  return null
}

/** What someone reads after they pulled the list down. */
async function pull(answer: Answer, onLine = true): Promise<string[]> {
  vi.stubGlobal('navigator', { onLine, language: 'en' })
  toasts.set([])
  const client = {
    call: async () => ({ added: 0, broken: [], ...answer }),
    subscribe: () => () => {},
  } as unknown as Client
  renderToString(createElement(ClientContext, { value: client }, createElement(Page)))
  await refresh()
  return toasts.get().map(({ text }) => text)
}

test('a pull without a network says so, and with one what it always said', async () => {
  vi.stubGlobal('document', { hidden: false, addEventListener: () => {} })
  const feeds = ['Alpha', 'Beta', 'Gamma'].map((title) => ({ id: title, title, error: 'Gone.' }))
  queries.setQueryData(['feeds.list', {}], { feeds })
  const [first] = feeds
  const one = first ? [first] : []
  const trouble = 'This network wants you to sign in first.'

  expect(await pull({ broken: feeds, trouble })).toEqual([trouble])
  // Nothing was due, so the engine has asked nobody. An older server says nothing about it either.
  expect(await pull({}, false)).toEqual([expect.stringContaining('This device is offline')])
  // Some browsers say that there is no network, but an answer is an answer.
  expect(await pull({ trouble: null }, false)).toEqual(['Nothing new'])

  expect(await pull({})).toEqual(['Nothing new'])
  expect(await pull({ broken: one, trouble: null })).toEqual(['Nothing new'])
  expect(await pull({ broken: feeds })).toEqual(['None of your feeds could be loaded.'])
  expect(await pull({ added: 2, broken: one, trouble })).toEqual(['2 new articles'])
  offered = 3
  expect(await pull({ trouble })).toEqual(['3 new articles'])
})
