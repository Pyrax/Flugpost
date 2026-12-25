import { useEffect, useRef, useState } from 'react'

/** Milliseconds between two looks at what has arrived, and the share of it that is shown each time. */
const pause = 40
const share = 0.14

/**
 * The word that is still growing, read from the end, because a very long one would take too long from every sign of it.
 * Chinese and Japanese have no spaces, but break between almost any two signs.
 */
const unfinished =
  /$(?<=([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]?[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]*))/u
/** The lines of a table. How wide its columns are is only known after the last one. */
const table = /(^|\n)( *\|[^\n]*(\n|$))+$/
/** The sign of a list, heading or quote whose first word is still missing. */
const lonely = /(^|\n)[ >]*([-+*]|#+|\d+[.)])? *$/
/** Everything in a line that Markdown has to see closed. What is still open ends up in the last group. */
const pairs =
  /\\.|(`+)(?!`).+?\1|\[(?:[^[\]]|\[[^\]]*\])*\](?:\([^)]*\)|(?=[^(]))|(\*+(?!\*)|(?<![\p{L}\p{N}])_+(?!_)|~~)(?=\S).*?\S\2|(`|!?\[|\*+(?=[^\s*])|(?<![\p{L}\p{N}])_+(?=[^\s_])|~~)/gu

/**
 * The part of an unfinished Markdown text that looks the same however it goes on: whole words, and no bold text, link
 * or table before its end. So a word that is shown never moves to another line.
 */
export function settled(text: string): string {
  const words = text.slice(0, text.length - (unfinished.exec(text)?.[1]?.length ?? 0))
  // Between fences every sign stands for itself.
  if ((words.match(/^ *```/gm)?.length ?? 0) % 2 === 1) return words.trimEnd()
  const line = words.lastIndexOf('\n', words.length - 2) + 1
  const open = [...words.slice(line).matchAll(pairs)].find((match) => match[3])
  const whole = open ? words.slice(0, line + open.index) : words
  return whole.replace(table, '$1').replace(lonely, '$1').trimEnd()
}

/** Shows a text at an even pace while it is written, however it arrives. A finished one is there at once. */
export function useWriting(text: string, isWriting: boolean): string {
  const [seen, setSeen] = useState(isWriting ? 0 : text.length)
  const goal = useRef(text.length)
  const isBehind = seen < text.length
  useEffect(() => {
    goal.current = text.length
  }, [text])
  useEffect(() => {
    if (!isBehind) return
    const timer = setInterval(
      () => setSeen((now) => now + Math.ceil((goal.current - now) * share)),
      pause,
    )
    return () => clearInterval(timer)
  }, [isBehind])
  return isBehind || isWriting ? settled(text.slice(0, seen)) : text
}
