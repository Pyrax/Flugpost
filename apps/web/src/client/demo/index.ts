import type { Client, Db, Value } from '@flugpost/core'
import sqlite from '@sqlite.org/sqlite-wasm'
import { type Platform, setPlatform, web } from '../../app/platform.ts'
import { look } from '../../app/theme.ts'
import { startEngine } from './seed.ts'

const photos = import.meta.glob<string>('./photos/*.webp', { eager: true, import: 'default' })
const photo = (name: string) =>
  new URL(photos[`./photos/${name}.webp`] ?? '', document.baseURI).href
async function openMemory(): Promise<Db> {
  const lib = await sqlite()
  const db = new lib.oo1.DB(':memory:')
  const all = (sql: string, params: Value[] = []) =>
    db.exec({
      sql,
      bind: params.length > 0 ? params : undefined,
      rowMode: 'object',
      returnValue: 'resultRows',
    })
  return {
    all: async (sql, params) => all(sql, params) as never[],
    async run(sql, params) {
      all(sql, params)
    },
    async batch(statements) {
      db.transaction(() => {
        for (const { sql, params } of statements) all(sql, params)
      })
    },
  }
}

const platform: Platform = { ...web, kind: 'demo' }

/** The whole app in one browser window: the real engine with a database in memory and invented outlets. */
export async function startDemo(): Promise<Client> {
  // Its data starts anew with every visit, and so does the first screen.
  localStorage.removeItem('flugpost:started')
  setPlatform(platform)
  // The database starts empty with every visit, so the look comes from the address or the last visit.
  const address = new URLSearchParams(location.search)
  const { theme, mode } = look.get()
  return startEngine({
    db: await openMemory(),
    photo,
    empty: address.has('empty'),
    settings: { theme: address.get('theme') ?? theme, mode },
  })
}
