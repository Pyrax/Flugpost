import { useConnections } from '@flugpost/app/connections'
import { langOf } from '@flugpost/app/content'
import { useData, useRun } from '@flugpost/app/data'
import { play } from '@flugpost/app/feedback'
import { t } from '@flugpost/app/language'
import { shareLinks, shareUrl } from '@flugpost/app/share'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import type { Article } from '@flugpost/core'
import { Copy, NotebookPen, Send } from 'lucide-react'
import { useState } from 'react'
import { navigate } from '../app/router.ts'
import { Button, Dialog, Loading, Spinner, WebLink } from '../ui/index.tsx'
import { useArticleActions } from './actions.ts'

/** The article someone wants to pass on. Opens the dialog below. */
export const sendTo = store<string | undefined>(undefined)

export function SendTo() {
  const id = sendTo.use()
  const close = () => sendTo.set(undefined)
  return (
    <Dialog title={t('Send to')} open={Boolean(id)} onClose={close}>
      {id && <Places id={id} close={close} />}
    </Dialog>
  )
}

function Places({ id, close }: { id: string; close: () => void }) {
  const run = useRun()
  const actions = useArticleActions()
  const { data: article } = useData('articles.get', { id })
  const { data: settings } = useData('settings.get')
  const { list } = useConnections()
  const [busy, setBusy] = useState<string>()
  if (!article || !list || !settings) return <Loading />

  const send = async (connection: string) => {
    setBusy(connection)
    const sent = await run('connections.send', { id: connection, articleId: id })
    setBusy(undefined)
    if (!sent) return
    play('save')
    toast(t('Sent to {name}', { name: sent.name }))
    close()
  }
  return (
    <div className="grid gap-5">
      <p className="outside text-muted" lang={langOf(article, 'title')} dir="auto">
        {article.title}
      </p>
      {list.length > 0 ? (
        <div className="services">
          {list.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              className="service flex items-center gap-2.5"
              disabled={Boolean(busy)}
              onClick={() => void send(id)}
            >
              {busy === id ? <Spinner /> : <Send className="size-4 flex-none text-accent" />}
              <span className="min-w-0 truncate">{name}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[0.9375rem]">
          {t(
            'Connect Notion, Readwise, Telegram, Slack and many others once, and they appear here.',
          )}
        </p>
      )}
      {article.url && (
        <div>
          <h3 className="mb-2 text-muted text-sm">{t('Share a link')}</h3>
          <Links article={article} own={settings.shareLinks} close={close} />
        </div>
      )}
      <div className="flex flex-wrap gap-2 border-line border-t pt-4">
        <Button small disabled={!article.url} onClick={() => void actions.copyLink(article)}>
          <Copy className="size-4" /> {t('Copy the link')}
        </Button>
        <Button
          small
          onClick={() => void actions.openInObsidian(article.id, settings.markdown.vault)}
        >
          <NotebookPen className="size-4" /> {t('Open in Obsidian')}
        </Button>
        <Button
          small
          className="ms-auto"
          onClick={() => {
            close()
            navigate({ view: 'settings', id: 'connections' })
          }}
        >
          {t('Connect a service')}
        </Button>
      </div>
    </div>
  )
}

const Links = ({
  article,
  own,
  close,
}: {
  article: Article
  own: { name: string; url: string }[]
  close: () => void
}) => (
  <div className="flex flex-wrap gap-x-4 gap-y-2.5 text-[0.9375rem]">
    {[...own, ...shareLinks].map((link) => (
      <WebLink key={link.name + link.url} href={shareUrl(link, article)} onClick={close}>
        {link.name}
      </WebLink>
    ))}
  </div>
)
