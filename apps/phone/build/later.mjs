/**
 * Loads the reader for Markdown at its first use. It builds many long patterns when it loads, and the app would
 * wait for them before its first frame, which has no Markdown.
 */
export default function later(code) {
  const start = "import { marked } from 'marked'\n"
  if (!code.includes(start))
    throw new Error('The import of the reader for Markdown looks different.')
  return code.replace(start, '').replaceAll('marked.parse(', "require('marked').marked.parse(")
}
