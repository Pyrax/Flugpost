import { openChat } from '@flugpost/app/chat'
import { knownArticle } from '@flugpost/app/data'
import { discussionOf } from '@flugpost/app/discussion'
import { t } from '@flugpost/app/language'
import { parseRoute } from '@flugpost/app/route'
import type { QuickAction } from '@flugpost/app/swipes'
import type { ArticleRow } from '@flugpost/core'
import {
  Bookmark,
  BookmarkX,
  ExternalLink,
  Mail,
  MailOpen,
  MessageCircle,
  Send,
  Share2,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { canShare, useArticleActions } from './actions.ts'
import { sendTo } from './open.tsx'

export interface Quick {
  label: string
  /** One word, for the sign beside an article that is swiped. */
  short: string
  icon: ReactNode
  run: () => void
}

/** Every link to an article can be held and swiped, in lists and on Home. */
export function articleAt(target: EventTarget | null): ArticleRow | undefined {
  const link = target instanceof Element && target.closest('#main a[href^="#"]')
  const id = link && parseRoute(link.getAttribute('href') ?? '').article
  return id ? knownArticle(id) : undefined
}

/** What one can do with an article without opening it. Some things need its website. */
export function useQuickActions() {
  const actions = useArticleActions()
  return (article: ArticleRow): Partial<Record<QuickAction, Quick>> => {
    const { id, read, bookmarked, url } = article
    const discussion = discussionOf(article)
    return {
      read: {
        label: read ? t('Mark as unread') : t('Mark as read'),
        short: read ? t('Unread') : t('Read'),
        icon: read ? <Mail /> : <MailOpen />,
        run: () => void actions.readStory(article, !read),
      },
      bookmark: {
        label: bookmarked ? t('Remove the bookmark') : t('Bookmark'),
        short: bookmarked ? t('Remove') : t('Bookmark'),
        icon: bookmarked ? <BookmarkX /> : <Bookmark />,
        run: () => void actions.bookmark(id, !bookmarked),
      },
      ask: {
        label: t('Ask the assistant'),
        short: t('Ask'),
        icon: <MessageCircle />,
        run: () => openChat({ articleId: id }),
      },
      send: {
        label: t('Send to'),
        short: t('Send'),
        icon: <Send />,
        run: () => sendTo.set(id),
      },
      ...(url && {
        ...(canShare() && {
          share: {
            label: t('Share'),
            short: t('Share'),
            icon: <Share2 />,
            run: () => actions.share(article),
          },
        }),
        site: {
          label: discussion?.isItself ? discussion.label : t('Open the website'),
          short: t('Website'),
          icon: <ExternalLink />,
          run: () => actions.openOriginal(article),
        },
      }),
    }
  }
}
