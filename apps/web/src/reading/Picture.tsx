import { t } from '@flugpost/app/language'
import { usePictures } from '@flugpost/app/pictures'
import type { Element, Output } from '@flugpost/core'
import { isIcon, isInside } from '@flugpost/core/content/nodes'
import { ImageDown } from 'lucide-react'
import { createContext, type MouseEvent, type SyntheticEvent, use, useState } from 'react'
import { flushSync } from 'react-dom'
import { isKnown, Spinner, soft } from '../ui/index.tsx'

/** What someone decided about all pictures of a text, which then counts more than the settings. */
export const AllPictures = createContext<'now' | 'none' | undefined>(undefined)
/** Those that came with an email. They are on this device already, so nothing keeps them back. */
export const OwnPictures = createContext<Output<'mail.pictures'> | undefined>(undefined)

type Shown = Pick<Element, 'src' | 'alt' | 'title' | 'width' | 'height'>

/** A picture inside an article. Where none may load, its description takes its place. */
export function Picture(picture: Shown) {
  const all = use(AllPictures)
  const own = use(OwnPictures)
  const { src = '', alt = '' } = picture
  if (isInside(src))
    return own && (own[src] ? <img {...picture} src={own[src]} alt={alt} tabIndex={-1} /> : alt)
  return all === 'none' ? alt : <LoadedPicture {...picture} isWanted={all === 'now'} />
}

/** Until it may load, a button takes its place and loads it anyway. */
function LoadedPicture({
  src = '',
  alt = '',
  title,
  width,
  height,
  isWanted,
}: Shown & { isWanted: boolean }) {
  const usual = usePictures()
  const when = isWanted ? 'now' : usual
  // The browser still has what was on the screen before, so it costs nothing to show it again.
  const [isHere, setHere] = useState(() => when !== 'never' && isKnown(src))
  const [isBroken, setBroken] = useState(false)
  /** How often someone asked for it. */
  const [asked, setAsked] = useState(0)
  // Once it is there, the button stays until the picture can take its place, so nothing moves twice.
  const [hasButton, setHasButton] = useState(false)
  /** It began to load by itself and failed. Its button is only a line, because it may not exist any more. */
  const [isLost, setLost] = useState(false)
  const mayLoad = when === 'now' || asked > 0
  // An icon between words is not worth a button.
  const isSmall = isIcon({ width, height })
  if (!when && !isHere) return null
  if (!mayLoad && !isHere) {
    if (isSmall) return alt
    if (!hasButton) setHasButton(true)
  }

  const ask = (event: MouseEvent) => {
    // The picture may be a link.
    event.preventDefault()
    event.stopPropagation()
    setBroken(false)
    setAsked(asked + 1)
  }
  const isWaiting = hasButton && !isHere
  // What has waited comes before anyone scrolls to it, so that its button does not change in front of them.
  const { onLoad, ...picture } = soft(src, hasButton)
  const arrive = (event: SyntheticEvent<HTMLImageElement>) => {
    const { currentTarget } = event
    const hadFocus = isWaiting && document.activeElement === currentTarget.previousElementSibling
    onLoad(event)
    flushSync(() => {
      setBroken(false)
      setHere(true)
    })
    // Whoever uses a keyboard goes on from here.
    if (hadFocus) currentTarget.focus({ preventScroll: true })
  }
  const label = alt || t('Load the picture')
  return (
    <>
      {isWaiting && (
        <button
          type="button"
          className="picture-button"
          // Its words must not decide in which direction the article is written.
          dir="auto"
          title={t('Load the picture')}
          aria-busy={asked > 0}
          // It keeps the room of the picture, but text alone needs none, and in a small one no word would fit.
          style={
            when !== 'never' && !isLost && Number(width) >= 120 && height
              ? { width: '100%', maxWidth: `${width}px`, aspectRatio: `${width} / ${height}` }
              : undefined
          }
          onClick={ask}
        >
          {asked > 0 ? <Spinner /> : <ImageDown aria-hidden />}
          <span>{isBroken ? `${t('Not loaded. Try again')}${alt && `: ${alt}`}` : label}</span>
        </button>
      )}
      {(mayLoad || isHere) && (
        <img
          key={asked}
          {...picture}
          className={isSmall ? 'icon' : undefined}
          alt={alt}
          title={title}
          // With its size known, a picture keeps its place free until it arrives.
          width={width}
          height={height}
          tabIndex={-1}
          referrerPolicy="no-referrer"
          hidden={isBroken || isWaiting}
          onLoad={arrive}
          onError={() => {
            setBroken(true)
            setHere(false)
            setAsked(0)
            if (hasButton || isSmall) return
            setHasButton(true)
            setLost(true)
          }}
        />
      )}
    </>
  )
}
