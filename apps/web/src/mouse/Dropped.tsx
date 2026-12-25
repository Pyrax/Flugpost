import { useOpml } from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import { useEffect, useRef, useState } from 'react'
import { siteOffer } from '../app/arrivals.ts'
import { navigate } from '../app/router.ts'
import { textOf } from '../client/text.ts'

/** Dropped there, an address is a text like any other. */
const isField = (target: EventTarget | null) =>
  target instanceof Element && target.matches('input, textarea')

/** Takes a list of feeds or the address of a website that is dragged here from outside the window. */
export function Dropped() {
  const [over, setOver] = useState<'file' | 'link'>()
  const file = useRef<Blob>(undefined)
  const { load } = useOpml(
    // More than this is no list of feeds.
    async () => file.current && textOf(file.current.slice(0, 5_000_000)),
    () => {},
  )
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    let isOwn = false
    let leaving: ReturnType<typeof setTimeout>
    const isWelcome = ({ dataTransfer, target }: DragEvent) => {
      const types = isOwn ? [] : (dataTransfer?.types ?? [])
      return types.includes('Files') || (types.includes('text/uri-list') && !isField(target))
    }
    const onOver = (event: DragEvent) => {
      if (!isWelcome(event)) return
      event.preventDefault()
      setOver(event.dataTransfer?.types.includes('Files') ? 'file' : 'link')
      // Nothing tells for sure that it has left the window again.
      clearTimeout(leaving)
      leaving = setTimeout(() => setOver(undefined), 800)
    }
    const onDrop = (event: DragEvent) => {
      if (!isWelcome(event)) return
      event.preventDefault()
      setOver(undefined)
      file.current = event.dataTransfer?.files[0]
      const url = event.dataTransfer?.getData('URL').trim() ?? ''
      if (file.current) void latest.current()
      else if (/^(https?|feed):/i.test(url)) {
        siteOffer.set(url)
        // The first page has a field for it too.
        if (!document.querySelector('[data-kind="welcome"]')) navigate({ view: 'feeds', id: 'add' })
      } else toast(t('This is not the address of a website.'), { tone: 'error' }) // WebKit does not hand out files.
    }
    const listeners = new AbortController()
    const { signal } = listeners
    addEventListener('dragstart', () => (isOwn = true), { signal })
    addEventListener('dragend', () => (isOwn = false), { signal })
    addEventListener('dragenter', onOver, { signal })
    addEventListener('dragover', onOver, { signal })
    addEventListener('drop', onDrop, { signal })
    return () => listeners.abort()
  }, [])
  return (
    over && (
      <div className="drop-here">
        {over === 'file' ? t('Drop a list of feeds here') : t('Drop a website here')}
      </div>
    )
  )
}
