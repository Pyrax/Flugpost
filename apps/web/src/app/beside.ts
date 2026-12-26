import { chatPanel } from '@flugpost/app/chat'
import { store } from '@flugpost/app/store'
import { hasColumns } from './platform.ts'

/** Whether the feeds show beside a list. */
export const treeOpen = store(true, 'tree')
/** Whether they lie above it, in a window that has no room for them beside it. */
export const treeOver = store(false)
/** Whether they leave out those in which everything is read. */
export const hidesRead = store(false, 'hides-read-feeds')

/** For whatever leads to the feeds. In a narrow window they have a page of their own instead. */
export const showFeeds = () =>
  (hasColumns() && !chatPanel.get().open ? treeOpen : treeOver).set(true)

/** The window to add a feed, to clean up those that do not work, or with those that are set aside. */
export const feedWindow = store<'add' | 'broken' | 'aside' | undefined>(undefined)
