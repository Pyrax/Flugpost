import { part } from './parts.tsx'

/*
 * Everything that shows an article or the text of an AI. The first page needs none of it, and what reads HTML and
 * Markdown is large, so it is loaded as soon as that page is on the screen.
 */
export const Reader = part(() => import('../reading/Reader.tsx').then((m) => m.Reader))
export const AiText = part(() => import('../reading/Content.tsx').then((m) => m.AiText))
export const PluginPage = part(() => import('../plugins/host.tsx').then((m) => m.PluginPage))
export const ChatPanel = part(() => import('../views/Chat.tsx').then((m) => m.ChatPanel))
export const ChatPage = part(() => import('../views/Chat.tsx').then((m) => m.ChatPage))
/** What stands beside the lists on a wide screen. A phone never needs it. */
export const TreePane = part(() => import('../reading/TreePane.tsx').then((m) => m.TreePane))
