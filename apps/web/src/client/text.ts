/**
 * The text of a file that someone chose. Old programs write a list of feeds in the letters of their country, and
 * PowerShell on Windows a list of packages in UTF-16. What can be UTF-8 is UTF-8, whatever it says about itself.
 */
export async function textOf(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const read = (letters: string, fatal = true) => new TextDecoder(letters, { fatal }).decode(bytes)
  const start = String.fromCharCode(...bytes.subarray(0, 200))
  const wide = { ÿþ: 'utf-16le', þÿ: 'utf-16be' }[start.slice(0, 2)]
  if (wide) return read(wide, false)
  try {
    return read('utf-8')
  } catch {
    // Some programs cut a title in the middle of a letter. The others are still UTF-8 then.
    const text = read('utf-8', false)
    const count = (signs: RegExp) => text.length - text.replace(signs, '').length
    if (count(/[\u0080-\ufffc]/g) > count(/\ufffd/g)) return text
  }
  // What can be read here is not UTF-16.
  const declared = /^\s*<\?xml[^>]*encoding=["'](?!utf-?16)([\w-]+)/i.exec(start)?.[1]
  try {
    return read(declared ?? 'windows-1252')
  } catch {
    // Nobody knows the name, or it is wrong.
    return read('windows-1252')
  }
}
