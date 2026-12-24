import { listenTo, type News } from './events.ts'

/**
 * One connection for all tabs of a browser. It stays open, and a browser has only six for a server without HTTP/2. So
 * with one for each tab, the seventh tab would wait for ever.
 */
const tabs = new Set<MessagePort>()
/** How the connection is, for a tab that comes later. */
let state: 'open' | 'broken' | undefined
let isListening = false

function tell(news: News): void {
  for (const tab of tabs) tab.postMessage(news)
  if (news === 'open' || news === 'broken') state = news
  if (news !== 'refused') return
  // Whoever signs in again asks again.
  isListening = false
  state = undefined
  tabs.clear()
}

addEventListener('connect', (event) => {
  const [tab] = (event as MessageEvent).ports
  if (!tab) return
  tab.onmessage = ({ data: base }: MessageEvent<string>) => {
    tabs.add(tab)
    if (state) tab.postMessage(state)
    if (!isListening) listenTo(base, tell)
    isListening = true
  }
})
