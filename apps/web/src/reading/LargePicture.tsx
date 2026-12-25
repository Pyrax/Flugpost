import { t } from '@flugpost/app/language'
import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { photoFrom } from '../app/photos.ts'
import { useLayer } from '../app/router.ts'
import { showBars } from '../app/shell.ts'
import { IconButton } from '../ui/index.tsx'
import './large.css'
import { makeZoomable } from './zoom.ts'

interface Large {
  /** The one in the article, which is here already. */
  src: string
  /** The file that the article links to, or the photo on its website. Both are often larger. */
  full?: string
  words: string
  width?: number
  height?: number
}

/** What was tapped. A key presses the link around a picture, and not the picture. */
const pressed = ({ target, detail }: MouseEvent) =>
  (detail === 0 && target instanceof HTMLAnchorElement && target.querySelector('img')) || target

/** A picture of an article that someone tapped, unless it leads to another page or is only an icon. */
function largeOf(target: EventTarget | null, photo: string | null): Large | undefined {
  if (!(target instanceof Element) || !target.closest('.reader-body')) return undefined
  // The airship has it painted on its board.
  if (photo && target.matches('canvas')) return { src: photo, words: '' }
  if (!(target instanceof HTMLImageElement) || !target.naturalWidth) return undefined
  // Each theme shows the photo above the article in a place of its own.
  const isPhoto = photo && target.getAttribute('src') === photoFrom(photo)
  if (!isPhoto && !target.matches('.prose img')) return undefined
  const link = target.closest('a')?.href
  const isFile = link && /^https?:[^?#]+\.(avif|gif|jpe?g|png|webp)([?#]|$)/i.test(link)
  if (link ? !isFile : target.naturalWidth < 120) return undefined
  const words = target.closest('figure')?.querySelector('figcaption')?.textContent ?? target.alt
  const src = target.currentSrc
  return {
    src,
    // One that came inside of an email is here as a whole, and the file behind its link would tell the sender.
    full: src.startsWith('data:') ? undefined : isFile ? link : isPhoto ? photo : undefined,
    words: words.trim(),
    width: target.naturalWidth,
    height: target.naturalHeight,
  }
}

/** Shows a picture of the article alone, as large as the screen, for whoever taps it. */
export function LargePicture({ photo }: { photo: string | null }) {
  const [picture, setPicture] = useState<Large>()
  useEffect(() => {
    const open = (event: MouseEvent) => {
      const { ctrlKey, metaKey, shiftKey } = event
      const next = ctrlKey || metaKey || shiftKey ? undefined : largeOf(pressed(event), photo)
      if (!next) return
      // The link around it would open the browser.
      event.preventDefault()
      event.stopPropagation()
      setPicture(next)
    }
    // The keyboard and a screen reader find the pictures too, as soon as they are here.
    const offer = (image: EventTarget | null) => {
      const found =
        image instanceof HTMLElement &&
        // Archive mirrors the photo in its floor, and nobody needs to go through it twice.
        !image.closest('[aria-hidden]') &&
        largeOf(image, photo)
      if (!found) return
      const name = [t('Show the picture large'), found.words].filter(Boolean).join(': ')
      // A key presses the link around it, which often has no words of its own.
      const link = image.closest('a')
      if (link) {
        if (!link.textContent?.trim()) link.ariaLabel = name
        return
      }
      image.tabIndex = 0
      image.role = 'button'
      image.ariaLabel = name
    }
    const onKey = (event: KeyboardEvent) => {
      const { key, target } = event
      if (!/^( |Enter)$/.test(key) || !(target instanceof HTMLElement)) return
      if (!target.matches('img, canvas')) return
      // Otherwise the same key would press the button that closes the picture.
      event.preventDefault()
      target.click()
    }
    for (const image of document.querySelectorAll('.reader-body :is(img, canvas)')) offer(image)
    const listeners = new AbortController()
    const heard = { signal: listeners.signal, capture: true }
    document.addEventListener('click', open, heard)
    document.addEventListener('load', ({ target }) => offer(target), heard)
    document.addEventListener('keydown', onKey, heard)
    return () => listeners.abort()
  }, [photo])
  return picture && <Shown picture={picture} onClose={() => setPicture(undefined)} />
}

function Shown({ picture, onClose }: { picture: Large; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const { full, words } = picture
  const [{ src, width = 0, height = 1 }, setFile] = useState(picture)
  const show = (file: HTMLImageElement) =>
    setFile((now) => ({
      ...now,
      src: file.src,
      width: file.naturalWidth,
      height: file.naturalHeight,
    }))
  useLayer(true, onClose)
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    showBars()
    return () => {
      element?.close()
      showBars()
    }
  }, [])
  useEffect(() => {
    if (!box.current || !image.current) return
    return makeZoomable(box.current, image.current, () => close.current())
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: another picture gets a window of its own
  useEffect(() => {
    if (!full) return
    const file = new Image()
    file.referrerPolicy = 'no-referrer'
    file.onload = () => file.naturalWidth > width && show(file)
    file.src = full
    return () => {
      file.onload = null
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className="large"
      aria-label={words || t('Picture')}
      onClose={onClose}
      // The key that opened it may still be down, and would press the button that closes it.
      onKeyDown={(event) => event.repeat && event.preventDefault()}
    >
      <div ref={box} className="large-box">
        <img
          ref={image}
          src={src}
          alt={words}
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={({ currentTarget }) => !width && show(currentTarget)}
          style={{
            aspectRatio: `${width} / ${height}`,
            // A small one does not become a blur.
            width: `min(100%, ${(100 * width) / height}cqh, ${2 * width}px)`,
          }}
        />
      </div>
      <IconButton label={t('Close')} className="large-close" onClick={onClose}>
        <X className="size-5" />
      </IconButton>
      {words && <p className="large-words">{words}</p>}
    </dialog>
  )
}
