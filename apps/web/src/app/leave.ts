/** Runs when someone leaves the page, and when the desktop app quits, whose window may still be there at that moment. */
export function onLeave(run: () => unknown): () => void {
  const onHide = () => document.hidden && void run()
  const onQuit = () => void run()
  document.addEventListener('visibilitychange', onHide)
  addEventListener('leave', onQuit)
  return () => {
    document.removeEventListener('visibilitychange', onHide)
    removeEventListener('leave', onQuit)
  }
}
