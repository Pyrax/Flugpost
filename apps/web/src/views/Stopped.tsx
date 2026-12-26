import { queries, useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { stopText, tidyText } from '@flugpost/app/stopped'
import { toast } from '@flugpost/app/toast'
import type { Stop } from '@flugpost/core/stop'
import { useEffect, useState } from 'react'
import { platform } from '../app/platform.ts'
import { say } from '../app/wait.ts'
import { Button, useConfirm, WebLink } from '../ui/index.tsx'

const limitHelp = 'https://github.com/Pyrax/Flugpost/blob/main/docs/cloudflare.md#limits'

/** What was read aloud last. Home begins anew with each visit, and once is enough. */
let said: string | undefined

/** The line on Home for as long as nothing new can be kept. It goes away by itself. */
export function Stopped({ stop }: { stop: Stop }) {
  const run = useRun()
  const { data: me } = useData('accounts.me')
  const [isBusy, setBusy] = useState(false)
  const [dialog, confirm] = useConfirm()
  const { rescue, kind } = platform()
  const isServer = kind === 'web'
  const text = stopText(stop, isServer, kind === 'browser')
  useEffect(() => {
    if (said !== text) say(text)
    said = text
  }, [text])
  // Whoever has made some room comes back to see whether it was enough.
  useEffect(() => {
    const look = () =>
      void (document.hidden || queries.invalidateQueries({ queryKey: ['storage.state'] }))
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])
  const tidy = async () => {
    const isSure = await confirm({
      title: t('Delete old read articles?'),
      text: t(
        isServer
          ? 'What everybody on this server read more than a week ago goes, whatever they chose under Reading. Bookmarks, notes and the newest articles of each feed stay.'
          : 'Everything that was read more than a week ago goes. Bookmarks, notes and the newest articles of each feed stay.',
      ),
      action: t('Delete'),
    })
    if (!isSure) return
    setBusy(true)
    const result = await run('storage.tidy', {})
    setBusy(false)
    if (result) toast(tidyText(result), { tone: result.isFull ? 'error' : 'plain' })
  }
  const isOwner = me?.role === 'owner'
  return (
    <section className="stopped panel" aria-label={t('Storage')}>
      <p>{text}</p>
      {stop.kind === 'full' && isOwner && (
        <Button small busy={isBusy} onClick={() => void tidy()}>
          {t('Delete old read articles')}
        </Button>
      )}
      {stop.kind === 'damaged' && rescue && (
        <Button small onClick={rescue}>
          {t('See what helps')}
        </Button>
      )}
      {stop.kind === 'limit' && isOwner && (
        <WebLink href={limitHelp}>{t('What you can do about it')}</WebLink>
      )}
      {dialog}
    </section>
  )
}
