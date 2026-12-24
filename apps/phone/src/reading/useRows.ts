import { openChat } from '@flugpost/app/chat'
import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { plainRow } from '@flugpost/app/settings'
import type { ArticleRow } from '@flugpost/core'
import {
  Bookmark,
  BookmarkX,
  ExternalLink,
  Mail,
  MailOpen,
  MessageCircle,
  Rss,
  Send,
  Share2,
} from 'lucide'
import { useCallback, useMemo } from 'react'
import { navigate, type Route } from '../router.ts'
import { type Item, openSheet } from '../ui/sheet.tsx'
import { useArticleActions } from './actions.ts'
import { useSendTo } from './SendTo.tsx'

/** What every list needs for its rows: names of outlets, marks for alerts and what a tap or a swipe does. */
export function useRows(list: Route) {
  const actions = useArticleActions()
  const sendTo = useSendTo()
  const { data: settings } = useData('settings.get')
  const { data: feeds } = useData('feeds.list')
  const { data: notices } = useData('notices.list')
  const { view, id } = list

  const outlets = useMemo(() => new Map(feeds?.feeds.map((feed) => [feed.id, feed.title])), [feeds])
  const alerts = useMemo(
    () =>
      new Set(notices?.filter(({ kind }) => kind === 'alert').map(({ articleId }) => articleId)),
    [notices],
  )

  const onOpen = useCallback(
    (article: ArticleRow) => {
      if (settings?.openOriginal && article.url) {
        actions.openOriginal(article)
        void actions.readStory(article)
      } else navigate({ view, id, article: article.id })
    },
    [settings?.openOriginal, view, id, actions],
  )
  const onRead = useCallback(
    (article: ArticleRow) => void actions.readStory(article, !article.read),
    [actions],
  )
  const onBookmark = useCallback(
    (article: ArticleRow) => void actions.bookmark(article.id, !article.bookmarked),
    [actions],
  )
  const onMenu = useCallback(
    (article: ArticleRow) => {
      const items: Item[] = [
        {
          label: article.read ? t('Mark as unread') : t('Mark as read'),
          icon: article.read ? Mail : MailOpen,
          run: () => onRead(article),
        },
        {
          label: article.bookmarked ? t('Remove the bookmark') : t('Bookmark'),
          icon: article.bookmarked ? BookmarkX : Bookmark,
          run: () => onBookmark(article),
        },
        {
          label: t('Ask the assistant'),
          icon: MessageCircle,
          run: () => openChat({ articleId: article.id }),
        },
        ...(article.url
          ? [
              { label: t('Send to'), icon: Send, run: () => void sendTo(article.id) },
              { label: t('Share'), icon: Share2, run: () => actions.share(article) },
              {
                label: t('Open the website'),
                icon: ExternalLink,
                run: () => actions.openOriginal(article),
              },
            ]
          : []),
        {
          label: outlets.get(article.feedId) ?? t('Feed'),
          icon: Rss,
          run: () => navigate({ view: 'feed', id: article.feedId }),
        },
      ]
      openSheet({ title: article.title, items })
    },
    [actions, onRead, onBookmark, outlets, sendTo],
  )

  return {
    settings,
    show: settings?.list ?? plainRow,
    outlets,
    alerts,
    handlers: { onOpen, onRead, onBookmark, onMenu },
  }
}
