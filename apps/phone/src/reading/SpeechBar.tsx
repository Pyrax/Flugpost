import { t } from '@flugpost/app/language'
import { pause, setSpeed, skip, speech, speed, speeds, stopListening } from '@flugpost/app/speech'
import { Pause, Play, SkipBack, SkipForward, X } from 'lucide'
import { IconButton, Tap } from '../ui/index.tsx'

/** Lies above every screen while something is read out. */
export function SpeechBar() {
  const now = speech.use()
  const rate = speed.use()
  if (!now) return null
  const faster = speeds[(speeds.indexOf(rate) + 1) % speeds.length] ?? 1
  return (
    <view
      className="appear flex flex-col overflow-hidden rounded-lg border border-line bg-raised"
      accessibility-label={t('Reading aloud')}
    >
      <view className="flex flex-row items-center py-0.5 pr-1 pl-4">
        <text className="min-w-0 flex-1 font-strong text-ink text-sm" text-maxline="1">
          {now.title}
        </text>
        <Tap
          onTap={() => setSpeed(faster)}
          label={t('Speed')}
          className="flex h-11 items-center justify-center px-2"
        >
          <text className="font-strong text-muted text-sm">{`${rate}×`}</text>
        </Tap>
        <IconButton icon={SkipBack} label={t('Back')} onTap={() => skip(-1)} />
        <IconButton
          icon={now.isPaused ? Play : Pause}
          label={now.isPaused ? t('Continue') : t('Pause')}
          onTap={() => pause(!now.isPaused)}
        />
        <IconButton icon={SkipForward} label={t('Forward')} onTap={() => skip(1)} />
        <IconButton icon={X} label={t('Stop')} onTap={stopListening} />
      </view>
      <view
        className="bg-accent"
        style={{ height: '2px', width: `${(now.at / now.parts.length) * 100}%` }}
      />
    </view>
  )
}
