import { useConnections } from '@flugpost/app/connections'
import { useClient, useData, useRun } from '@flugpost/app/data'
import { play } from '@flugpost/app/feedback'
import { t } from '@flugpost/app/language'
import { shareLinks, shareUrl } from '@flugpost/app/share'
import { toast } from '@flugpost/app/toast'
import type { Article } from '@flugpost/core'
import { Plus, Send, Share2 } from 'lucide'
import { navigate } from '../router.ts'
import { Loading } from '../ui/index.tsx'
import { Entries, type Item, openSheet } from '../ui/sheet.tsx'
import { openLink, useArticleActions } from './actions.ts'

/** Passes an article on: to connected services first, then through links that need no set-up. */
export function useSendTo() {
  const client = useClient()
  const actions = useArticleActions()
  return async (id: string) => {
    const article = await client.call('articles.get', { id }).catch(() => undefined)
    if (article)
      openSheet({
        title: t('Send to'),
        body: <Places article={article} share={() => actions.share(article)} />,
      })
  }
}

function Places({ article, share }: { article: Article; share: () => void }) {
  const run = useRun()
  const { data: settings } = useData('settings.get')
  const { list } = useConnections()
  if (!list || !settings) return <Loading />
  const send = async (connection: string) => {
    const sent = await run('connections.send', { id: connection, articleId: article.id })
    if (!sent) return
    play('save')
    toast(t('Sent to {name}', { name: sent.name }))
  }
  const links: Item[] = article.url
    ? [
        { heading: t('Share a link') },
        { label: t('Apps on this phone'), icon: Share2, run: share },
        ...[...settings.shareLinks, ...shareLinks].map((link) => ({
          label: link.name,
          run: () => openLink(shareUrl(link, article)),
        })),
      ]
    : []
  return (
    <Entries
      items={[
        ...(list.length === 0
          ? [
              {
                heading: t(
                  'Connect Notion, Readwise, Telegram, Slack and many others once, and they appear here.',
                ),
              },
            ]
          : []),
        ...list.map(({ id, name }) => ({ label: name, icon: Send, run: () => void send(id) })),
        {
          label: t('Connect a service'),
          icon: Plus,
          run: () => navigate({ view: 'settings', id: 'connections' }),
        },
        ...(links.length > 0 ? (['line'] as const) : []),
        ...links,
      ]}
    />
  )
}
