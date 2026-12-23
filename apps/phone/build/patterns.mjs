import { parse } from 'acorn'

/**
 * Turns literals such as /\p{L}/u into RegExp('\\p{L}', 'u'). Lynx stops at such a literal while it reads the code,
 * but it can make the pattern later, once src/web/patterns.ts has put the characters in.
 */
export default function patterns(code) {
  if (!/\\p\{/i.test(code)) return code
  const found = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    if (node.type === 'Literal' && node.regex && /\\p\{/i.test(node.regex.pattern)) found.push(node)
    for (const [key, value] of Object.entries(node)) if (key !== 'regex') walk(value)
  }
  walk(
    parse(code, { sourceType: 'module', ecmaVersion: 'latest', allowReturnOutsideFunction: true }),
  )
  let out = code
  for (const { start, end, regex } of found.sort((a, b) => b.start - a.start))
    out = `${out.slice(0, start)}RegExp(${JSON.stringify(regex.pattern)}, ${JSON.stringify(regex.flags)})${out.slice(end)}`
  return out
}
