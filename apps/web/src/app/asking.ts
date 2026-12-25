import { chatPanel, openChat } from '@flugpost/app/chat'
import { store } from '@flugpost/app/store'
import { ChatPanel } from './late.tsx'
import { softly } from './moves.ts'
import { readRoute } from './router.ts'

/** Whether the assistant is on the screen. It comes and goes together with the room that others make for it. */
export const isAsking = store(false)

const follow = () => {
  const { open } = chatPanel.get()
  if (open !== isAsking.get()) softly(() => isAsking.set(open))
}
chatPanel.subscribe(() => {
  const loading = chatPanel.get().open && ChatPanel.prepare()
  if (loading) void loading.then(follow, follow)
  else follow()
})

/** The page of the assistant has a chat on the screen already, and that one stays. */
export const askAssistant = (articleId?: string) => {
  const { view, article } = readRoute()
  openChat(view === 'chat' && !article ? chatPanel.get() : { articleId })
}
