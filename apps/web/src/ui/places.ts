import { drawn } from '../app/wait.ts'

/** Whoever uses keys or a screen reader. Both press without a place on the screen. */
let isByKey = false

/** The button with the focus, or anything in a window, and what stood after and before it, from the inside to the outside. */
let last: HTMLElement | undefined
let around: [after: Element | null, before: Element | null][] = []
let page = ''

/** The button like that one, or else the first thing that can be pressed. */
function nextIn(box: Element, { className }: Element): HTMLElement | undefined {
  const inside = [...box.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')]
  if (box instanceof HTMLElement && box.matches('button:not(:disabled), a[href]')) inside.push(box)
  const seen = inside.filter((one) => one.checkVisibility())
  return seen.find((one) => one.className === className) ?? seen[0]
}

function placeFor(lost: Element): HTMLElement | undefined {
  for (const way of [0, 1] as const)
    for (const beside of around)
      for (let box = beside[way]; box?.isConnected; ) {
        const next = nextIn(box, lost)
        if (next) return next
        box = way ? box.previousElementSibling : box.nextElementSibling
      }
  return undefined
}

// A button may go with what it does, such as "Add" beside a feed, or the whole line of one that someone leaves. Browsers
// then forget where that was, and the next key begins at the top of the page. The same goes for a window that was opened
// from another page. An article does this by itself, see Text.tsx. In a chat, all that is near is older than the answer to
// come.
new MutationObserver(() => {
  if (!last || last.isConnected) return
  const lost = last
  last = undefined
  // Another page says by itself what gets the focus, and most windows and the assistant give it back.
  void drawn().then(() => {
    if (!isByKey || location.hash !== page || document.activeElement !== document.body) return
    const main = lost.closest('dialog') && document.querySelector<HTMLElement>('#main')
    // After Enter in a field, a window goes on to its next step, and the button nearby is the one that closes it.
    const place = (lost.matches('input, textarea') ? undefined : placeFor(lost)) ?? main
    place?.focus()
  })
}).observe(document, { childList: true, subtree: true })

addEventListener(
  'focusin',
  ({ target }) => {
    const isOne =
      target instanceof HTMLElement &&
      target.matches('button, dialog *') &&
      !target.closest('.reader, .talk')
    last = isOne ? target : undefined
    around = []
    page = location.hash
    for (let box: Element | null = last ?? null; box; box = box.parentElement) {
      if (box.matches('#main, dialog, .chat-panel')) break
      around.push([box.nextElementSibling, box.previousElementSibling])
    }
  },
  { capture: true },
)
for (const kind of ['keydown', 'pointerdown', 'click'] as const)
  addEventListener(
    kind,
    ({ type, detail }) => {
      isByKey = type === 'keydown' || (type === 'click' && detail === 0)
    },
    { capture: true, passive: true },
  )
