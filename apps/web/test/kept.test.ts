import { expect, test, vi } from 'vitest'
import { valuesIn } from '../src/app/kept.ts'

/** As much of a database as is needed here. Like Chrome, it may report the end of a transaction before its answer. */
function browser(error?: Error) {
  const commits: string[] = []
  const transaction = (_: string, mode: string) => {
    let isOver = false
    const request = {
      onsuccess: () => {},
      get result() {
        if (!isOver) throw new Error('The request has not finished.')
        return 'kept'
      },
    }
    const one = {
      error,
      oncomplete: () => {},
      onabort: () => {},
      objectStore: () => ({ get: () => request, put: () => request }),
      commit: () => commits.push(mode),
    }
    setTimeout(() => (error ? one.onabort() : one.oncomplete()), 1)
    setTimeout(() => {
      isOver = true
      request.onsuccess()
    }, 5)
    return one
  }
  const opened = { result: { transaction }, onsuccess: () => {} }
  setTimeout(() => opened.onsuccess(), 1)
  vi.stubGlobal('indexedDB', { open: () => opened })
  return commits
}

test('waits for the answer when the browser reports the end first', async () => {
  const commits = browser()
  const values = valuesIn('test')
  expect(await values('readonly', (store) => store.get('one'))).toBe('kept')
  expect(commits).toEqual([])
  await values('readwrite', (store) => store.put('two', 'one'))
  expect(commits).toEqual(['readwrite'])
})

test('says when there was no room', async () => {
  browser(new Error('No room.'))
  await expect(valuesIn('test')('readwrite', (store) => store.put('two', 'one'))).rejects.toThrow(
    'No room.',
  )
})
