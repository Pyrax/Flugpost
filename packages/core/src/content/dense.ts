/** Chinese, Japanese and Thai letters, for a pattern. These languages have no spaces between words. */
export const dense = '\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f'

const letter = new RegExp(`[${dense}]`)
/** Whether a word may stand in the middle of others, where neither a space nor the index of the search tells it apart. */
export const hasDense = (text: string) => letter.test(text)

/** Each two letters that stand side by side, where no space tells words apart. */
export const pairsOf = (word: string): string[] =>
  word.length > 1
    ? Array.from({ length: word.length - 1 }, (_, at) => word.slice(at, at + 2))
    : [word]
