export interface Change {
  type: 'same' | 'added' | 'removed'
  text: string
}

/** Compares two texts word by word, for showing what an AI changed. A capital letter alone is no change. */
export function diffWords(before: string, after: string, split = splitWords): Change[] {
  const [a, b] = [split(before), split(after)]
  const [x, y] = [a, b].map((words) => words.map((word) => word.toLowerCase())) as [
    string[],
    string[],
  ]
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
  /** Words count more than the signs between them, and those that go on together more than ones apart. */
  const same = (i: number, j: number) =>
    at(i + 1, j + 1) +
    (/[\p{L}\p{N}]/u.test(x[i] as string) ? 4 : 1) +
    (i + 2 < a.length && x[i + 1] === y[j + 1] && x[i + 2] === y[j + 2] ? 1 : 0)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const apart = Math.max(at(i + 1, j), at(i, j + 1))
      table[i * width + j] = x[i] === y[j] ? Math.max(same(i, j), apart) : apart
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
    if (i < a.length && j < b.length && x[i] === y[j] && at(i, j) === same(i, j)) {
      push('same', a[i++] as string)
      j++
    } else if (i < a.length && (j === b.length || at(i + 1, j) >= at(i, j + 1)))
      push('removed', a[i++] as string)
    else push('added', b[j++] as string)
  }
  return changes
}

/** Chinese, Japanese and Thai put no spaces between their words. */
const isDense = (text: string) => /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/.test(text)

/**
 * What a text is made of. A vowel sign or an accent of its own belongs to its word, and so do the signs of -5, A+ and C#,
 * which mean something else without them.
 */
const parts = new RegExp(
  [
    '\\s+',
    '(?<![\\p{L}\\p{N}])[-−+]\\d+(?:[.,]\\d+)*(?![\\p{L}\\p{N}])',
    '\\d+(?:[.,]\\d+)+',
    '[\\p{L}\\p{N}][\\p{L}\\p{N}\\p{M}]*(?:[+#]+(?![\\p{L}\\p{N}]))?',
    '[^\\s\\p{L}\\p{N}]',
  ].join('|'),
  'gu',
)

/** Every word, number, space and sign of a text. Together they are the text again. */
export const splitWords = (text: string): string[] =>
  isDense(text)
    ? Array.from(
        new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text),
        (it) => it.segment,
      )
    : (text.match(parts) ?? [])
