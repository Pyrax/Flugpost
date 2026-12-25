import { useConnections } from '@flugpost/app/connections'
import { langOf } from '@flugpost/app/content'
import { useData, useRun } from '@flugpost/app/data'
import { play } from '@flugpost/app/feedback'
import { t } from '@flugpost/app/language'
import { shareLinks, shareUrl } from '@flugpost/app/share'
import { toast } from '@flugpost/app/toast'
import { Link, NotebookPen, Send } from 'lucide-react'
import { useState } from 'react'
import { navigate } from '../app/router.ts'
import { Button, Dialog, Loading, Spinner } from '../ui/index.tsx'
import { useArticleActions } from './actions.ts'
import { sendTo } from './open.tsx'

export function SendTo() {
  const id = sendTo.use()
  // Another article may be in this window by the time that a slow service has the first one.
  const close = () => sendTo.set((now) => (now === id ? undefined : now))
  return (
    <Dialog title={t('Send to')} open={Boolean(id)} onClose={close}>
      {id && <Places id={id} close={close} />}
    </Dialog>
  )
}

const place = 'service flex items-center gap-2.5'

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
      <p className="outside wrap-anywhere text-muted" lang={langOf(article, 'title')} dir="auto">
        {article.title}
      </p>
      {list.length > 0 ? (
        <div className="services">
          {list.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              className={place}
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
          {/* These names are short, so two of them also fit beside each other on a narrow phone. */}
          <div className="services grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]">
            <button type="button" className={place} onClick={() => void actions.copyLink(article)}>
              <Link className="size-4 flex-none text-accent max-[350px]:hidden" />{' '}
              {t('Copy the link')}
            </button>
            {[...settings.shareLinks, ...shareLinks].map((link) => (
              <a
                key={link.name + link.url}
                href={shareUrl(link, article)}
                target="_blank"
                rel="noopener noreferrer"
                className={place}
                onClick={close}
              >
                <span className="wrap-anywhere min-w-0">{link.name}</span>
              </a>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2 border-line border-t pt-4">
        {(settings.markdown.vault || settings.markdown.folder) && (
          <Button onClick={() => void actions.openInObsidian(article.id, settings.markdown.vault)}>
            <NotebookPen className="size-4" /> {t('Open in Obsidian')}
          </Button>
        )}
        <Button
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
