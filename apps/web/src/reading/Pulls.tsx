import { t } from '@flugpost/app/language'
import { useRefresh } from '@flugpost/app/lists'
import { ArrowUp, RefreshCw } from 'lucide-react'
import { useRef, useState } from 'react'
import { usePull } from '../ui/pull.ts'
import { openFeeds } from './trouble.tsx'

/** Checks the feeds for whoever pulls a page down over its top. */
export function PullToRefresh({
  box,
  of,
  feed,
}: {
  box: () => HTMLElement | null
  /** What the page is made of. Another theme has a page of its own. */
  of?: unknown
  feed?: string
}) {
  const sign = useRef<HTMLDivElement>(null)
  const refresh = useRefresh(openFeeds)
  const [busy, setBusy] = useState(false)
  usePull({
    sign,
    box,
    of,
    edge: 'top',
    run: () => {
      setBusy(true)
      // With many feeds this takes a while. The bar at the top of the window tells the rest.
      const patience = new Promise((done) => setTimeout(done, 1500))
      void Promise.race([refresh(feed), patience]).then(() => setBusy(false))
    },
  })
  return (
    <div ref={sign} className="pull" data-busy={busy || undefined} aria-hidden="true">
      <RefreshCw />
    </div>
  )
}

/** Asks the website for more, for whoever pulls an article up over its end. */
export function PullForMore({ ask }: { ask: (() => void) | undefined }) {
  const sign = useRef<HTMLDivElement>(null)
  usePull({ sign, box: () => sign.current?.closest('.reader'), edge: 'bottom', run: ask })
  return (
    <div className="sticky bottom-0 z-2 grid h-0 items-end justify-items-center">
      <div ref={sign} className="pull pull-up" aria-hidden="true">
        <ArrowUp />
        <span>{t('Look for more on the website')}</span>
        <span>{t('Let go to look for more')}</span>
      </div>
    </div>
  )
}
