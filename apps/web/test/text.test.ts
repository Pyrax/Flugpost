import { expect, test } from 'vitest'
import { textOf } from '../src/client/text.ts'

/** One byte for each letter, as before UTF-8. */
const old = (text: string) => new Blob([Uint8Array.from(text, (letter) => letter.charCodeAt(0))])

test('reads a file from an old program or from PowerShell', async () => {
  const list = (letters: string) => `<?xml version="1.0" encoding="${letters}"?><opml>Köln</opml>`
  expect(await textOf(old(list('ISO-8859-1')))).toBe(list('ISO-8859-1'))
  expect(await textOf(old('<?xml encoding="windows-1251"?>\u00c4\u00e0'))).toMatch(/Да$/)
  expect(await textOf(old('Köln'))).toBe('Köln')
  expect(await textOf(old('ÿþj\0s\0'))).toBe('js')
  expect(await textOf(old('þÿ\0j\0s'))).toBe('js')
  expect(await textOf(old(list('utf-16')))).toBe(list('utf-16'))
  // One letter that a program cut in half must not spoil the others.
  const cut = new Blob([list('UTF-8'), Uint8Array.of(0xe6, 0x97), 'Zürich'])
  expect(await textOf(cut)).toMatch(/>Köln<.*Zürich$/)
  // A broken letter at the end must not spoil the others either.
  expect(await textOf(old('<?xml encoding="Shift_JIS"?>\x93\xfa\x96{\x81'))).toMatch(/日本/)
  // Some programs write UTF-8 and claim something else.
  for (const letters of ['utf-16', 'iso-8859-1', 'nothing'])
    expect(await textOf(new Blob([list(letters)]))).toBe(list(letters))
  expect(await textOf(new Blob(['\ufeffjackson==3.0']))).toBe('jackson==3.0')
  expect(await textOf(new Blob([]))).toBe('')
})
