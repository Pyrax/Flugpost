const small = new Set(['the', 'der', 'die', 'das', 'le', 'la', 'les', 'el', 'of', 'and', 'und', 'news', 'blog', 'rss', 'feed'])

/** Three letters for a feed, like an airport code: "heise online" is HEI, "The Hacker News" is HAC. */
export function feedCode(title: string, taken: Iterable<string> = []): string {
  const used = new Set(taken)
  const words = title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
  const strong = words.filter((word) => !small.has(word.toLowerCase()))
  const source = strong.length > 0 ? strong : words
  const letters = source.join('')
  const candidates = [
    source.length === 1 && letters.length === 3 ? letters : '',
    source.length >= 3 ? source.map((word) => word[0]).join('').slice(0, 3) : '',
    letters.slice(0, 3),
    ...Array.from(letters.slice(2), (letter) => letters.slice(0, 2) + letter),
    ...Array.from(letters.slice(1), (letter, i) => letters.slice(0, 1) + letter + (letters[i + 2] ?? '')),
    ...Array.from('XYZ123456789', (letter) => letters.slice(0, 2).padEnd(2, 'X') + letter),
  ]
  return candidates.find((code) => code.length === 3 && !used.has(code)) ?? (letters.slice(0, 3).padEnd(3, 'X') || 'XXX')
}
