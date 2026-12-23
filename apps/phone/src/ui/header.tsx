import { t } from '@flugpost/app/language'
import { ArrowLeft } from 'lucide'
import type { ReactNode } from 'react'
import { around } from '../look.ts'
import { goBack, usePlace } from '../router.ts'
import { useTheme } from '../themes/index.ts'
import { IconButton } from './index.tsx'

/** The band at the top of every screen but Home: the way back, the title and a few actions, on the picture of the theme. */
export function Header({
  title,
  middle,
  children,
}: {
  title?: string
  /** Takes the place of the title, for the search field. */
  middle?: ReactNode
  children?: ReactNode
}) {
  const { insets } = around.use()
  const { Band } = useTheme()
  const { isPushed } = usePlace()
  return (
    <view
      className="relative flex-shrink-0 overflow-hidden"
      style={{ paddingTop: `${insets.top}px` }}
    >
      <Band />
      <view
        className="flex flex-row items-center pr-2"
        style={{ height: '58px', paddingLeft: isPushed ? '6px' : '20px' }}
      >
        {isPushed ? (
          <IconButton icon={ArrowLeft} color="onScene" label={t('Back')} onTap={goBack} />
        ) : null}
        {middle ?? (
          <text
            className="min-w-0 flex-1 font-head text-scene text-xl leading-tight tracking-head"
            text-maxline="1"
            accessibility-traits="header"
          >
            {title ?? ''}
          </text>
        )}
        {children}
      </view>
    </view>
  )
}
