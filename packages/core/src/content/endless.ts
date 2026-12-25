/** More of the same than anyone means, also between the rows of a very wide table. */
const longest = 2000
/** Wherever a longer row begins, one of these parts lies in it and comes again within the same length. */
const part = longest / 4

/**
 * An AI that gets stuck repeats the same signs until its answer is full. To read thousands of them as Markdown, again
 * and again while more arrive, would stop the app, so only the beginning of such a row stays. While a text is written,
 * what stays of it only grows.
 */
export function withoutEndless(text: string): string {
  let kept = ''
  let from = 0
  for (let at = 0; at + part < text.length; at += part) {
    const next = text.slice(at + 1, at + 2 * part).indexOf(text.slice(at, at + part))
    if (next < 0) continue
    /** After how many signs the text says the same again. In JSON, two backslashes belong together. */
    const step = Math.max(2, next + 1)
    let start = at
    while (start > from && text[start - 1] === text[start - 1 + step]) start--
    // Another emoji may end like the one that repeats.
    if (/[\udc00-\udfff]/.test(text.charAt(start))) start++
    let end = at + part
    while (end < text.length && text[end] === text[end - step]) end++
    const most = Math.ceil(longest / step) * step
    if (end - start > most) {
      kept += text.slice(from, start + most)
      // Only whole repetitions go, so nothing is cut in half and the rest follows as it was meant.
      from = end === text.length ? end : end - ((end - start) % step)
    }
    at = end - part
  }
  return kept + text.slice(from)
}
