import { useData } from '@flugpost/app/data'
import { useWaitsForWifi } from '@flugpost/app/pictures'
import { useEffect } from 'react'
import { bare, getPictures } from '../themes/pictures.ts'
import { softly } from './moves.ts'
import { applyLook, type Look, look } from './theme.ts'

/** The pictures behind the page. */
export const scenery = () =>
  Promise.allSettled(
    [...document.querySelectorAll<HTMLImageElement>('.scene img')]
      .filter((picture) => picture.checkVisibility())
      .map((picture) => picture.decode()),
  )

/**
 * Downloads the pictures of the theme that is on, if they are not here. That is so after an update of an app that
 * brought them along until then, and when another device or the assistant has chosen the theme.
 */
export function useMissingPictures(now: Look): void {
  const isBare = bare.use().has(now.theme) && now.colors?.picture !== false
  // Only the settings tell whether to wait for Wi-Fi.
  const knows = useData('settings.get').data !== undefined
  const waits = useWaitsForWifi()
  const mayLoad = knows && !waits
  useEffect(() => {
    if (!isBare || !mayLoad) return
    let isOver = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let pause = 3000
    const load = () => {
      clearTimeout(timer)
      if (document.hidden) return
      getPictures(now.theme).then(
        () => look.get() === now && softly(() => applyLook(now), scenery),
        () => {
          clearTimeout(timer)
          if (isOver) return
          // A new connection may need a moment, and nothing tells when a website is back.
          timer = setTimeout(load, pause)
          pause = Math.min(pause * 2, 3600_000)
        },
      )
    }
    load()
    addEventListener('online', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      isOver = true
      clearTimeout(timer)
      removeEventListener('online', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [now, isBare, mayLoad])
}
