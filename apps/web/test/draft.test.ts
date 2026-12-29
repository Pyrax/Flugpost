import type { Client } from '@flugpost/core'
import { expect, test, vi } from 'vitest'
import { dropDraft, keepDraft, saveDraft } from '../src/reading/draft.ts'

test('saves a note with the next start that the app could not save any more', async () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  })
  const call = vi.fn(async () => {})
  const client = { call } as unknown as Client
  const note = { id: 'one', text: 'Read this again', before: 'Read this' }
  keepDraft(note)
  call.mockRejectedValueOnce(new Error('The disk is full'))
  await expect(saveDraft(client)).rejects.toThrow('The disk is full')
  await saveDraft(client)
  expect(call).toHaveBeenLastCalledWith('articles.note', note)
  expect(kept.size).toBe(0)
  await saveDraft(client)
  expect(call).toHaveBeenCalledTimes(2)
})

test('keeps what someone wrote while the note before it was being saved', () => {
  const setItem = vi.fn()
  const removeItem = vi.fn()
  const note = { id: 'one', text: 'Read this again', before: 'Read this' }
  const getItem = () => JSON.stringify({ ...note, text: 'Read this again soon' })
  vi.stubGlobal('localStorage', { getItem, setItem, removeItem })
  dropDraft(note)
  expect(removeItem).not.toHaveBeenCalled()
  dropDraft({ ...note, text: 'Read this again soon' })
  expect(removeItem).toHaveBeenCalledOnce()
})
