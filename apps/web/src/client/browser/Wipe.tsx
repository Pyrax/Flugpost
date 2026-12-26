import { t } from '@flugpost/app/language'
import { Button, useConfirm } from '../../ui/index.tsx'

/** Asks first, because nothing brings it back. */
export function WipeButton({ onWipe }: { onWipe: () => Promise<void> }) {
  const [dialog, confirm] = useConfirm()
  const ask = async () => {
    const yes = await confirm({
      title: t('Delete everything in this browser?'),
      text: t(
        'What you have not synced is lost, such as bookmarks and notes that no other device has.',
      ),
      action: t('Delete'),
    })
    if (yes) await onWipe()
  }
  return (
    <>
      <Button onClick={() => void ask()}>{t('Delete everything here')}</Button>
      {dialog}
    </>
  )
}
