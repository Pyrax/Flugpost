import { useDeviceAi } from '@flugpost/app/device-ai'
import { t } from '@flugpost/app/language'
import { Button, Switch } from '../../ui/index.tsx'
import { Section } from './parts.tsx'

/** The AI that a phone brings along, or why this one has none. */
export function DeviceAi() {
  const ai = useDeviceAi()
  if (!ai) return null
  return (
    <Section title={t('On this phone')} about={ai.about}>
      {ai.canUse && (
        <Switch
          label={ai.name}
          hint={ai.hint}
          checked={ai.isOn}
          disabled={ai.busy}
          onChange={(on) => void ai.set(on)}
        />
      )}
      {ai.tryAgain && (
        <Button small busy={ai.busy} onClick={() => void ai.tryAgain?.()}>
          {t('Try again')}
        </Button>
      )}
    </Section>
  )
}
