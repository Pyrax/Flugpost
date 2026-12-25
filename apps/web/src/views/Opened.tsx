import { messageOf, useClient } from '@flugpost/app/data'
import { useOpml } from '@flugpost/app/feeds'
import { plural, t } from '@flugpost/app/language'
import { during, toast } from '@flugpost/app/toast'
import { useEffect, useRef } from 'react'
import { fileOffer } from '../app/arrivals.ts'
import { platform } from '../app/platform.ts'
import { useConfirm } from '../ui/index.tsx'

/** Says what is in a file that another app has opened with this one. Nobody follows anything in it before a tap. */
export function OpenedFile() {
  const client = useClient()
  const isOffered = fileOffer.use()
  const [dialog, confirm] = useConfirm()
  const opml = useRef<string>(undefined)
  const { load } = useOpml(
    async () => opml.current,
    () => {},
  )
  const read = async () => {
    opml.current = await platform().files?.take?.()
    return opml.current === undefined
      ? undefined
      : client.call('feeds.count', { opml: opml.current })
  }
  const offer = async () => {
    const found = await during(t('Reading the file'), read())
    if (!found) return
    const feeds = plural(found.feeds, '{n} feed', '{n} feeds')
    const folders = plural(found.folders, '{n} folder', '{n} folders')
    const isWanted = await confirm({
      title: t('Import feeds'),
      text:
        found.folders > 0
          ? t('This file has {feeds} in {folders}.', { feeds, folders })
          : t('This file has {feeds}.', { feeds }),
      action: plural(found.feeds, 'Follow {n} feed', 'Follow {n} feeds'),
      isSafe: true,
    })
    if (isWanted) await load()
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: every file is taken once
  useEffect(() => {
    if (!isOffered) return
    fileOffer.set(false)
    offer().catch((error) => toast(messageOf(error), { tone: 'error' }))
  }, [isOffered])
  return dialog
}
