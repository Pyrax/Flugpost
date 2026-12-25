/**
 * The text of a file that someone chose. Old programs write a list of feeds in the letters of their country, and
 * PowerShell on Windows a list of packages in UTF-16. What can be UTF-8 is UTF-8, whatever it says about itself.
 */
export async function textOf(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const start = String.fromCharCode(...bytes.subarray(0, 200))
  const wide = { ÿþ: 'utf-16le', þÿ: 'utf-16be' }[start.slice(0, 2)]
  const declared = /^\s*<\?xml[^>]*encoding=["']([\w-]+)/.exec(start)?.[1]
  for (const name of [wide ?? 'utf-8', declared])
    try {
      return new TextDecoder(name, { fatal: true }).decode(bytes)
    } catch {
      // These are other letters, or nobody knows the name.
    }
  return new TextDecoder('windows-1252').decode(bytes)
}
