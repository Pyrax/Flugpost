import { t } from '@flugpost/app/language'
import { pause, setSpeed, skip, speech, speed, speeds, stopListening } from '@flugpost/app/speech'
import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { IconButton } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'

/** Stays on every page while something is read out. */
export function SpeechBar() {
  const now = speech.use()
  const rate = speed.use()
  if (!now) return null
  return (
    <section className="speech" aria-label={t('Reading aloud')}>
      <span className="speech-title">{now.title}</span>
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
        className="button button-quiet button-small tabular-nums"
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
      <span
        aria-hidden
        className="speech-progress"
        style={{ width: `${(now.at / now.parts.length) * 100}%` }}
      />
    </section>
  )
}
