export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Two frames later, what has changed is on the screen. */
export const drawn = () =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))

/**
 * Read aloud once for whoever does not see the change. After that, nobody meets it again at the end of the page. An open
 * window hides the page from a screen reader, so it has a place for this too.
 */
export function say(text: string, lang = ''): void {
  if (!text) return
  const line = document.createElement('span')
  if (lang) line.lang = lang
  line.textContent = text
  const place = [...document.querySelectorAll('dialog[open] > [role="status"]')].at(-1)
  ;(place ?? document.querySelector('#said'))?.append(line)
  setTimeout(() => line.remove(), 5000)
}
