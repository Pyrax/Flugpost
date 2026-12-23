import { plural, t } from '@flugpost/app/language'
import { useEmptyReason, useRefresh } from '@flugpost/app/lists'
import type { ReactNode } from 'react'
import { navigate, type Route } from '../router.ts'
import { Button, Empty, Spinner } from '../ui/index.tsx'

export const openFeeds = () => navigate({ view: 'feeds' })

/** Why a list is empty, when the reason is not that everything was read. */
export function useTrouble(route: Route): ReactNode | undefined {
  const { isWaiting, broken } = useEmptyReason(route)
  const refresh = useRefresh(openFeeds)
  const [first] = broken
  if (isWaiting)
    return (
      <Empty
        title={t('Fetching your first articles')}
        text={t('This takes a few seconds. They appear here on their own.')}
      >
        <Spinner size={26} />
      </Empty>
    )
  if (!first) return undefined
  const isOne = broken.length === 1
  return (
    <Empty
      title={
        isOne
          ? t('{name} could not be loaded', { name: first.title })
          : plural(broken.length, '', '{n} feeds could not be loaded')
      }
      text={isOne ? first.error : broken.map(({ title }) => title).join(', ')}
    >
      <Button look="solid" onTap={() => void refresh(isOne ? first.id : undefined)}>
        {t('Try again')}
      </Button>
      <Button onTap={openFeeds}>{t('Show your feeds')}</Button>
    </Empty>
  )
}
