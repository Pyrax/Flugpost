import { chatPanel } from '@flugpost/app/chat'
import { store } from '@flugpost/app/store'
import { ChatPanel } from './late.tsx'
import { softly } from './moves.ts'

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
