import { t } from '@flugpost/app/language'
import { pause, setSpeed, skip, speech, speed, speeds, stopListening } from '@flugpost/app/speech'
import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { pathOf, useRoute } from '../app/router.ts'
import { IconButton } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'

/** The bar has one or two rows and grows with the letters. Each page leaves as much room at its end, see widths.css. */
function tellHeight(bar: HTMLElement) {
  const { style } = document.documentElement
  const observer = new ResizeObserver(() => {
    // The keyboard hides it on a phone on its side, and the page should not move for that.
    if (bar.offsetHeight) style.setProperty('--speech', `${bar.offsetHeight}px`)
  })
  observer.observe(bar)
  return () => observer.disconnect()
}

/** Stays on every page while something is read out. */
export function SpeechBar() {
  const now = speech.use()
  const rate = speed.use()
  const route = useRoute()
  if (!now) return null
  const { title, place } = now
  return (
    <section ref={tellHeight} className="speech" aria-label={t('Reading aloud')}>
      <a href={pathOf('view' in place ? place : { ...route, ...place })} className="speech-title">
        <span className="line-clamp-2">{title}</span>
      </a>
      <div className="flex">
        <IconButton label={t('Back')} onClick={() => skip(-1)}>
          <SkipBack className="size-[1.1rem]" />
        </IconButton>
        <IconButton
          label={t(now.isPaused ? 'Continue' : 'Pause')}
          shortcut="l"
          onClick={() => pause(!now.isPaused)}
        >
          {now.isPaused ? <Play className="size-5" /> : <Pause className="size-5" />}
        </IconButton>
        <IconButton label={t('Forward')} onClick={() => skip(1)}>
          <SkipForward className="size-[1.1rem]" />
        </IconButton>
        <Menu
          label={t('Speed')}
          className="icon-button font-semibold text-sm tabular-nums"
          trigger={`${rate}×`}
          items={speeds.map((value) => ({
            label: `${value}×`,
            checked: value === rate,
            run: () => setSpeed(value),
          }))}
        />
        <IconButton label={t('Stop')} onClick={stopListening}>
          <X className="size-5" />
        </IconButton>
      </div>
      <span
        aria-hidden
        className="speech-progress"
        style={{ width: `${(now.at / now.parts.length) * 100}%` }}
      />
    </section>
  )
}
