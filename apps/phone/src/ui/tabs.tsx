import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { Bookmark, House, type IconNode, Inbox, Rss, ScrollText } from 'lucide'
import { around } from '../look.ts'
import { navigate, type Place, type Route } from '../router.ts'
import { Icon, Tap } from './index.tsx'
import { goUp } from './top.ts'

/** Without the room that Android needs below it. */
export const tabsHeight = 59

interface Tab {
  label: string
  icon: IconNode
  view: Route['view']
  on: Route['view'][]
  dot?: boolean
}

export function Tabs({ place }: { place: Place }) {
  const { insets } = around.use()
  const { data } = useData('home.get')
  const tabs: Tab[] = [
    { label: t('Home'), icon: House, view: 'home', on: ['home'] },
    {
      label: t('Unread'),
      icon: Inbox,
      view: 'unread',
      on: ['unread', 'all', 'alerts'],
      dot: Boolean(data?.fresh),
    },
    { label: t('Bookmarks'), icon: Bookmark, view: 'bookmarks', on: ['bookmarks'] },
    { label: t('Summaries'), icon: ScrollText, view: 'summaries', on: ['summaries'] },
    { label: t('Feeds'), icon: Rss, view: 'feeds', on: ['feeds'] },
  ]
  return (
    <view
      className="flex flex-row border-line border-t bg-panel px-1"
      style={{ paddingBottom: `${insets.bottom}px` }}
    >
      {tabs.map(({ label, icon, view, on, dot }) => {
        const active = on.includes(place.view)
        return (
          <Tap
            key={view}
            chosen={active}
            onTap={() => (active ? goUp(place.key) : navigate({ view }))}
            className="flex flex-1 flex-col items-center justify-center gap-1"
            style={{ height: `${tabsHeight - 1}px` }}
          >
            <view className="relative">
              <Icon icon={icon} color={active ? 'accent' : 'muted'} size={21} />
              {dot && !active ? (
                <view
                  className="absolute rounded-full border-2 border-panel bg-accent"
                  style={{ top: '-3px', right: '-4px', width: '10px', height: '10px' }}
                />
              ) : null}
            </view>
            <text
              className={active ? 'font-strong text-accent' : 'text-muted'}
              style={{ fontSize: '0.72rem' }}
              text-maxline="1"
            >
              {label}
            </text>
          </Tap>
        )
      })}
    </view>
  )
}
