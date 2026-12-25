import { language, t } from '@flugpost/app/language'
import { napChoices, useTimeLeft } from '@flugpost/app/sleep'
import { Moon } from 'lucide-react'
import { type Ref, useState } from 'react'
import { Menu } from '../ui/menu.tsx'
import { isEpisode, keepPlace, napAfter, placeOf } from './playing.ts'

/** 754 seconds are 12:34. */
const clockOf = (seconds: number) =>
  new Date(seconds * 1000)
    .toISOString()
    .slice(seconds < 3600 ? 14 : 11, 19)
    .replace(/^0/, '')

/**
 * A sound or a film. Below an episode of a podcast stands where it will go on, and once it plays, what stops it for
 * whoever falls asleep.
 */
export function Player({ tag, src }: { tag: 'audio' | 'video'; src: string }) {
  // Both have the same attributes.
  const Tag = tag as 'audio'
  const [place, setPlace] = useState(() => placeOf(src))
  const [episode, setEpisode] = useState<HTMLMediaElement>()
  return (
    <>
      <Tag
        ref={keepPlace as Ref<HTMLAudioElement>}
        src={src}
        controls
        preload="none"
        onPlay={() => setPlace(0)}
        onDurationChange={({ currentTarget }) =>
          setEpisode(isEpisode(currentTarget) ? currentTarget : undefined)
        }
      />
      {(episode || place >= 10) && (
        <div className="player-line" lang={language} dir="auto">
          {episode ? (
            <SleepTimer player={episode} />
          ) : (
            t('Goes on at {time}', { time: clockOf(place) })
          )}
        </div>
      )}
    </>
  )
}

function SleepTimer({ player }: { player: HTMLMediaElement }) {
  const left = useTimeLeft()
  const name = t('Sleep timer')
  return (
    <Menu
      label={left ? `${name}: ${left}` : name}
      className="button button-quiet"
      trigger={
        <>
          <Moon className="size-[1.1rem]" /> {left ?? name}
        </>
      }
      items={napChoices(
        (nap) => napAfter(player, nap),
        // A radio station has none.
        Number.isFinite(player.duration),
      )}
    />
  )
}
