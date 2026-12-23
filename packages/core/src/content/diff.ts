export interface Change {
  type: 'same' | 'added' | 'removed'
  text: string
}

/** Compares two texts word by word, for showing what an AI changed. */
export function diffWords(before: string, after: string): Change[] {
  const a = split(before)
  const b = split(after)
  // The longest common sequence needs a table of both lengths, so very long texts are compared as a whole.
  if (a.length * b.length > 4_000_000) {
    return [
      { type: 'removed', text: before },
      { type: 'added', text: after },
    ]
  }
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  const at = (i: number, j: number) => table[i * width + j] as number
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1))
    }
  }
  const changes: Change[] = []
  const push = (type: Change['type'], text: string) => {
    const last = changes.at(-1)
    if (last?.type === type) last.text += text
    else changes.push({ type, text })
  }
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push('same', a[i++] as string)
      j++
    } else if (i < a.length && (j === b.length || at(i + 1, j) >= at(i, j + 1)))
      push('removed', a[i++] as string)
    else push('added', b[j++] as string)
  }
  return changes
}

const split = (text: string) => text.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []
