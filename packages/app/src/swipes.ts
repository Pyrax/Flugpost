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
  ['read', t('Read or unread')],
  ['bookmark', t('Bookmark')],
  ['ask', t('Ask the assistant')],
  ['send', t('Send to')],
  ['share', t('Share')],
  ['site', t('Open the website')],
  ['nothing', t('Nothing')],
]

/** "Swipe an article to the right: Read or unread." for each side that does something. */
export function swipeHints({ right, left }: Swipes): string[] {
  const names = new Map(swipeChoices())
  const name = (swipe: Swipe) => names.get(swipe) ?? ''
  return [
    ...(right === 'nothing' ? [] : [t('Swipe to the right: {action}', { action: name(right) })]),
    ...(left === 'nothing' ? [] : [t('Swipe to the left: {action}', { action: name(left) })]),
    t('Hold: everything else'),
  ]
}
