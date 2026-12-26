import { onWifi, waitsForWifi } from '@flugpost/app/pictures'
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
  useEffect(() => {
    if (!isBare) return
    const load = () => {
      if (document.hidden || waitsForWifi()) return
      getPictures(now.theme).then(
        () => look.get() === now && softly(() => applyLook(now), scenery),
        () => {},
      )
    }
    load()
    const stop = onWifi(load)
    addEventListener('online', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      stop()
      removeEventListener('online', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [now, isBare])
}
