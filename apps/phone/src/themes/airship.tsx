import { t } from '@flugpost/app/language'
import cityDay from '@flugpost/themes/pictures/airship/day-small.webp'
import cityNight from '@flugpost/themes/pictures/airship/night-small.webp'
import shipDay from '@flugpost/themes/pictures/airship/ship-day.webp'
import shipNight from '@flugpost/themes/pictures/airship/ship-night.webp'
import { useEffect, useRef, useState } from 'react'
import { around, useMode } from '../look.ts'
import { usePlace } from '../router.ts'
import { arriving, landing, Tube, times, useFlight } from '../ui/flight.tsx'
import { cx, Photo } from '../ui/index.tsx'
import { photoId, type Rect, screen, shipId } from '../ui/measure.ts'
import { Briefing, Counts, newsLine, StoryMeta, StoryTap, titleOf } from './parts.tsx'
import type { PhoneTheme } from './types.ts'

const City = ({ strip }: { strip?: boolean }) => {
  const night = useMode() === 'dark'
  return (
    <view className="absolute inset-0 overflow-hidden bg-scrim">
      <image
        src={night ? cityNight : cityDay}
        mode="aspectFill"
        className={cx('absolute', strip === false && 'drift')}
        style={
          strip === undefined
            ? { left: '-60%', width: '180%', top: '0px', height: '100%' }
            : { left: '0px', width: strip ? '100%' : '125%', top: '-90px', height: '420px' }
        }
      />
      <view className={cx('absolute inset-0', strip === undefined && 'city-shade')} />
    </view>
  )
}

/** The picture of the airship is 710 wide and 460 high. The board below it hangs at a slight angle. */
const picture = { width: 710, height: 460 }
const hung = { left: 126.5, top: 260.5, width: 403.2, height: 180.5, angle: -3.3 }
/** The middle of the board, around which the airship turns until the board is level. */
const middle = { left: 332.96, top: 339 }
const percent = (part: number, all: number) => `${(part / all) * 100}%`
const board = {
  left: percent(hung.left, picture.width),
  top: percent(hung.top, picture.height),
  width: percent(hung.width, picture.width),
  height: percent(hung.height, picture.height),
  transform: `rotate(${hung.angle}deg)`,
  transformOrigin: '0% 0%',
} as const

const Hull = ({ onReady }: { onReady?: () => void }) => (
  <image
    bindload={onReady}
    binderror={onReady}
    src={useMode() === 'dark' ? shipNight : shipDay}
    mode="scaleToFill"
    className="absolute inset-0 h-full w-full"
  />
)

const BoardPhoto = ({ photo, onReady }: { photo?: string | null; onReady?: () => void }) => (
  <Photo
    src={photo}
    className="absolute inset-0"
    onReady={onReady}
    instead={
      <view className="absolute inset-0 flex items-center justify-center">
        <text className="font-head text-3xl text-scene">Flugpost</text>
      </view>
    }
  />
)

/** What the billboard shows right now. An airship that comes into an article still carries it. */
let shownLast: string | null | undefined

/** The airship carries the photo of the story on the billboard below it. */
const Airship = ({ photo }: { photo: string | null | undefined }) => {
  const { key } = usePlace()
  useEffect(() => {
    shownLast = photo
    homePhoto = photo
  }, [photo])
  return (
    <view id={shipId(key)} className="relative w-full" style={{ aspectRatio: 710 / 460 }}>
      <view className="absolute inset-0 float">
        <Hull />
        <view className="absolute overflow-hidden" style={board}>
          <BoardPhoto photo={photo} />
        </view>
      </view>
    </view>
  )
}

const flightTime = 760

/**
 * The airship flies up until its billboard is as wide as the screen. When it carried another photo, the billboard
 * changes to the one of this article on the way, like an old television.
 */
function Arrival({ photo }: { photo: string }) {
  const { phase, from, to, hero, ready, key } = useFlight()
  const { insets } = around.use()
  const [carried] = useState(() => shownLast)
  const [isLoaded, setIsLoaded] = useState(false)
  const [isNear, setIsNear] = useState(phase === 'here')
  const [isDone, setIsDone] = useState(phase === 'here')
  const isOther = carried !== photo
  const home = to?.ship

  // The airship takes over from the one on the screen below. Until it is complete, that one stays to be seen.
  const missing = useRef(new Set(carried ? ['hull', 'photo'] : ['hull']))
  const have = (part: string) => {
    if (missing.current.delete(part) && missing.current.size === 0) ready()
  }
  useEffect(() => {
    if (phase !== 'here') return
    shownLast = photo
    const timers = [
      setTimeout(() => setIsNear(true), flightTime * 0.55),
      setTimeout(() => setIsDone(true), flightTime + 80),
    ]
    return () => timers.forEach(clearTimeout)
  }, [phase, photo])

  // One unit of the picture in pixels, with the board a little wider than the screen.
  const unit = (screen.width * 1.035) / hung.width
  const boardTop = insets.top + 60
  const own = {
    left: screen.width / 2 - middle.left * unit,
    top: boardTop + (hung.height / 2) * unit - middle.top * unit,
    width: picture.width * unit,
    height: picture.height * unit,
  }
  /** From its place in this article to another place, on Home for example. */
  const placeAt = (other: Rect, turn: number, down = 0) => {
    const scale = other.width / own.width
    // The airship turns and grows around the middle of its board.
    const x = other.left + middle.left * unit * scale - (own.left + middle.left * unit)
    const y = other.top + down + middle.top * unit * scale - (own.top + middle.top * unit)
    return `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${scale.toFixed(4)}) rotate(${turn}deg)`
  }
  const away = (side: 1 | -1): Rect => ({
    left: side > 0 ? screen.width * 1.15 : -screen.width * 1.5,
    top: insets.top + 40,
    width: screen.width * 1.1,
    height: 0,
  })
  // While the text of the article is scrolled away, the airship is too.
  const scrolled = hero ? hero.top : 0
  const path =
    phase === 'here'
      ? `translate(0px, 0px) scale(1) rotate(${-hung.angle}deg)`
      : phase === 'before'
        ? placeAt(from?.ship ?? away(1), 0)
        : home
          ? placeAt(home, 0, -scrolled)
          : placeAt(away(-1), 0)

  return (
    <view
      id={photoId(key, 'hero')}
      className="relative"
      style={{ height: `${boardTop + hung.height * unit + 12}px` }}
    >
      <view className="absolute inset-0 overflow-hidden" style={arriving(phase, 'ground')}>
        <City strip={false} />
      </view>
      <view
        className="absolute"
        style={{
          left: `${own.left}px`,
          top: `${own.top}px`,
          width: `${own.width}px`,
          height: `${own.height}px`,
          transform: path,
          transformOrigin: `${percent(middle.left, picture.width)} ${percent(middle.top, picture.height)}`,
          ...(phase === 'before'
            ? { opacity: 0 }
            : {
                opacity: 1,
                transition: `transform ${phase === 'after' ? times.back + 60 : flightTime}ms ${landing}`,
              }),
        }}
      >
        <view className={cx('absolute inset-0', isDone && 'hover')}>
          <Hull onReady={() => have('hull')} />
          <view className="absolute overflow-hidden bg-scrim" style={board}>
            {/* The new photo loads below the old one, so that the change does not have to wait for it. */}
            <BoardPhoto
              photo={photo}
              onReady={() => {
                setIsLoaded(true)
                if (!isOther) have('photo')
              }}
            />
            {isOther && phase !== 'after' ? (
              <Tube on={isNear && isLoaded} className="absolute inset-0">
                <BoardPhoto photo={carried} onReady={() => have('photo')} />
              </Tube>
            ) : null}
            {/* The photo of Home waits unseen, so that it is there at once on the way back. */}
            {isDone && (from?.ship || home) && homePhoto && homePhoto !== photo ? (
              <view
                className={cx('absolute inset-0', phase === 'after' && 'tube-in')}
                style={{ opacity: phase === 'after' ? 1 : 0 }}
              >
                <BoardPhoto photo={homePhoto} />
              </view>
            ) : null}
            {phase === 'after' && home && homePhoto !== photo ? (
              <Tube on className="absolute inset-0" />
            ) : null}
          </view>
        </view>
      </view>
    </view>
  )
}

/** The photo of the airship on Home, to which its billboard returns. */
let homePhoto: string | null | undefined

export const airship: PhoneTheme = {
  Scene: () => <City />,
  Band: () => <City strip />,
  Brand: () => <text className="font-head text-2xl text-scene tracking-head">Flugpost</text>,

  pick(home, take) {
    const lead = take([...(home.lead ? [home.lead] : []), ...home.latest], 1)
    const alerts = take(home.alerts, 1)
    return {
      lead,
      cards: [...alerts, ...take([...home.features, ...home.latest], 4 - alerts.length)],
    }
  },

  Front: ({ home, picks: { lead = [], cards = [] } }) => (
    <view className="flex flex-col">
      {lead.map((lead) => (
        <StoryTap key={lead.id} article={lead} className="flex flex-col">
          <view style={{ width: '108%', marginLeft: '-4%', marginTop: '2px' }}>
            <Airship photo={lead.imageUrl} />
          </view>
          <view className="flex flex-col px-5 pt-1">
            <text className="font-strong text-base text-scene-accent">{newsLine(home)}</text>
            <text
              className="mt-2 font-head text-scene tracking-head"
              style={{ fontSize: '2.8rem', lineHeight: '2.75rem' }}
              text-maxline="5"
            >
              {titleOf(lead)}
            </text>
            {lead.excerpt ? (
              <text className="mt-3 mb-2.5 text-base text-scene leading-snug" text-maxline="4">
                {lead.excerpt}
              </text>
            ) : null}
            <StoryMeta article={lead} home={home} className="text-scene" />
          </view>
        </StoryTap>
      ))}
      <view className="mt-6 flex flex-row flex-wrap justify-between px-5 pb-6">
        {cards.map((article) => (
          <StoryTap
            key={article.id}
            article={article}
            className="mb-3 flex flex-col overflow-hidden rounded-ui bg-panel"
            style={{ width: '48.4%' }}
          >
            {article.imageUrl ? (
              <Photo
                of={article.id}
                src={article.imageUrl}
                className="w-full"
                style={{ aspectRatio: 1.7 }}
              />
            ) : null}
            <view className="flex flex-col gap-1.5 px-3 pt-2.5 pb-3.5">
              <text
                className={cx(
                  'font-head text-xl leading-head tracking-head',
                  article.read ? 'text-muted' : 'text-ink',
                )}
                text-maxline="5"
              >
                {titleOf(article)}
              </text>
              <StoryMeta article={article} home={home} form="card" />
            </view>
          </StoryTap>
        ))}
      </view>
      <view className="flex flex-col gap-5 bg-panel px-5 pt-7 pb-3">
        <Briefing home={home} />
        <Counts home={home} />
        <text className="mt-3 font-head text-3xl text-ink leading-head">{t('Latest')}</text>
      </view>
    </view>
  ),

  isOnPicture: true,
  Hero: ({ article }) => (article.imageUrl ? <Arrival photo={article.imageUrl} /> : null),
}
