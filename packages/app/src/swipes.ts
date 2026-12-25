import { t } from './language.ts'
import { store } from './store.ts'

/** What one can do with an article without opening it. */
export type QuickAction = 'read' | 'bookmark' | 'ask' | 'send' | 'share' | 'site'
type Swipe = QuickAction | 'nothing'
type Swipes = { right: Swipe; left: Swipe }

/** What swiping an article does. Only a screen for fingers has it, so every device keeps its own. */
export const swipes = store<Swipes>({ right: 'read', left: 'bookmark' }, 'swipes')

/** Whether this person knows how to swipe, because they did it or said so. */
export const knowsSwipes = store(false, 'knows-swipes')

export const swipeChoices = (): [Swipe, string][] => [
  ['read', t('Mark as read')],
  ['bookmark', t('Bookmark')],
  ['ask', t('Ask the assistant')],
  ['send', t('Send to')],
  // Not every browser can share.
  ...('share' in navigator ? [['share', t('Share')] satisfies [Swipe, string]] : []),
  ['site', t('Open the website')],
  ['nothing', t('Nothing')],
]

/** "Swipe right to mark as read" for each side that does something. */
export function swipeHints({ right, left }: Swipes): string[] {
  const aims: Record<Swipe, string> = {
    read: t('mark as read'),
    bookmark: t('bookmark'),
    ask: t('ask the assistant'),
    send: t('send to another service'),
    share: t('share'),
    site: t('open the website'),
    nothing: '',
  }
  return [
    aims[right] && t('Swipe right to {action}', { action: aims[right] }),
    aims[left] && t('Swipe left to {action}', { action: aims[left] }),
    t('Hold an article for more'),
  ].filter(Boolean)
}
