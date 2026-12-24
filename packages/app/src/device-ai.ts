import type { Output } from '@flugpost/core'
import { useState } from 'react'
import { useData, useRun } from './data.ts'
import { t } from './language.ts'

type Device = NonNullable<Output<'ai.device'>['device']>

/** Why there is none on this phone, or not yet. */
function problemOf({ id, name, state }: Device): string | undefined {
  const isAndroid = id === 'gemini-nano'
  if (state === 'never')
    return isAndroid
      ? t(
          '{name} is not available on this phone. It needs for example a Pixel 9, a Galaxy S25 or a newer one.',
          { name },
        )
      : t(
          '{name} is not available on this iPhone. It needs an iPhone 15 Pro or a newer one. There, the language, the region and free space in its settings decide.',
          { name },
        )
  if (state === 'old')
    return isAndroid
      ? t('{name} needs a newer version of Android. Look for it in the settings of the phone.', {
          name,
        })
      : t('{name} needs iOS 26 or newer, and an iPhone 15 Pro or a newer one.', { name })
  if (state === 'off') return t('Switch on {name} in the settings of the phone first.', { name })
  if (state !== 'later') return undefined
  return isAndroid
    ? t(
        '{name} is not ready on this phone. Only some phones have it, such as Pixel 9 and Galaxy S25. There it can take some hours, and an update of “Android AICore” in the Play Store can help.',
        { name },
      )
    : t('The iPhone is still preparing {name}. That can take a while.', { name })
}

function hintFor({ state, progress, hasFailed, connection }: Device): string {
  if (state === 'loading')
    return progress === undefined
      ? t('The phone is loading it')
      : t('The phone is loading it: {n} %', { n: Math.floor(progress * 100) })
  if (state === 'missing')
    return hasFailed
      ? t('The phone could not load it. Is there a connection and enough space?')
      : t('The phone has to load it first, best over Wi-Fi')
  if (state === 'tired')
    return t('Android gives it a break, because it has used a lot of battery. It goes on later.')
  return connection ? t('Works while Flugpost is open') : t('Ready to use')
}

/** The AI that this phone brings along. Nothing where there is no phone. */
export function useDeviceAi() {
  const run = useRun()
  const [busy, setBusy] = useState(false)
  const { data } = useData(
    'ai.device',
    {},
    // The person may switch it on in the settings of the phone in the meantime.
    {
      every: (now) =>
        now?.device ? ({ ready: 0, loading: 1500 }[now.device.state as 'ready'] ?? 5000) : 0,
    },
  )
  const device = data?.device
  if (!device) return undefined
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true)
    await work()
    setBusy(false)
  }
  const switchOn = () => act(() => run('ai.useDevice', {}))
  const { id, name, state, connection } = device
  // Whoever uses it already can still switch it off.
  const problem = connection ? undefined : problemOf(device)
  return {
    name,
    canUse: !problem,
    hint: problemOf(device) ?? hintFor(device),
    about: [
      problem ?? t('For titles and short texts. It is free, and your articles stay on this phone.'),
      id === 'gemini-nano' &&
        state !== 'never' &&
        t('Google learns how well it runs, but gets no texts.'),
    ]
      .filter(Boolean)
      .join(' '),
    busy,
    isOn: Boolean(connection),
    set: (on: boolean) =>
      on || !connection ? switchOn() : act(() => run('ai.disconnect', { id: connection })),
    /** When it is switched on but the phone has no model. */
    tryAgain: connection && state === 'missing' ? switchOn : undefined,
  }
}
