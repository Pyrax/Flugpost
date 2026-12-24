import { t } from '@flugpost/app/language'
import { Globe, Link } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { platform } from '../app/platform.ts'
import { copy } from '../reading/actions.ts'
import { ActionList } from '../ui/menu.tsx'

interface Clicked {
  url: string
  x: number
  y: number
}

/** For links to websites in the desktop app. The menu of its web view would open them inside the window. */
export function LinkMenu() {
  const [now, setNow] = useState<Clicked>()
  const latest = useRef(now)
  if (now) latest.current = now
  useEffect(() => {
    if (platform().kind !== 'desktop') return
    const onMenu = (event: MouseEvent) => {
      const { target, clientX: x, clientY: y } = event
      const link = target instanceof Element && target.closest<HTMLAnchorElement>('a[href^="http"]')
      if (!link || event.defaultPrevented) return
      event.preventDefault()
      setNow({ url: link.href, x, y })
    }
    document.addEventListener('contextmenu', onMenu)
    return () => document.removeEventListener('contextmenu', onMenu)
  }, [])
  if (!latest.current) return null
  const { url, x, y } = latest.current
  return (
    <ActionList
      label={t('Link')}
      title={url}
      open={Boolean(now)}
      onClose={() => setNow(undefined)}
      place={() => ({ left: x, right: x, top: y, bottom: y })}
      align="start"
      items={[
        { label: t('Open the website'), icon: <Globe />, run: () => void window.open(url) },
        { label: t('Copy the link'), icon: <Link />, run: () => copy(url, t('Link copied')) },
      ]}
    />
  )
}
