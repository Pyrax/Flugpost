import { openChat } from '@flugpost/app/chat'
import { useClient, useData } from '@flugpost/app/data'
import { type HomeModel, homeInput, places, renewHome, useHome } from '@flugpost/app/home'
import { plural, t } from '@flugpost/app/language'
import { useNewer, useRefresh } from '@flugpost/app/lists'
import { speech } from '@flugpost/app/speech'
import { useMainThreadRef } from '@lynx-js/react'
import type { MainThread } from '@lynx-js/types'
import { Bell, MessageCircle, Search, Settings } from 'lucide'
import { useMemo } from 'react'
import { around } from '../look.ts'
import { Day, linesOf, Newer } from '../reading/List.tsx'
import { Row } from '../reading/Row.tsx'
import { openFeeds, useTrouble } from '../reading/trouble.tsx'
import { useRows } from '../reading/useRows.ts'
import { navigate } from '../router.ts'
import { useTheme } from '../themes/index.ts'
import {
  Below,
  Button,
  cx,
  Empty,
  IconButton,
  Loading,
  Problem,
  type Scrolled,
  Spinner,
} from '../ui/index.tsx'
import { Refreshable } from '../ui/refresh.tsx'
import { toTop, useWayUp } from '../ui/top.ts'

const home = { view: 'home' } as const
const listId = 'front-page'
const up = () => toTop(listId)

/** The name of the app and the ways to everything that has no tab. */
function Top() {
  const { insets } = around.use()
  const { Brand } = useTheme()
  const { data: notices } = useData('notices.list', { status: 'new' })
  const alerts = notices?.filter(({ kind }) => kind === 'alert').length ?? 0
  return (
    <view
      className="flex flex-row items-center justify-between pr-2 pl-5"
      style={{ paddingTop: `${insets.top}px`, height: `${insets.top + 62}px` }}
    >
      <Brand />
      <view className="flex flex-row">
        {alerts > 0 ? (
          <IconButton
            icon={Bell}
            color="onScene"
            label={plural(alerts, '{n} new alert', '{n} new alerts')}
            onTap={() => navigate({ view: 'alerts' })}
          >
            <view
              className="absolute rounded-full bg-scene-accent"
              style={{ top: '9px', right: '9px', width: '9px', height: '9px' }}
            />
          </IconButton>
        ) : null}
        <IconButton
          icon={Search}
          color="onScene"
          label={t('Search')}
          onTap={() => navigate({ view: 'search' })}
        />
        <IconButton
          icon={MessageCircle}
          color="onScene"
          label={t('Assistant')}
          onTap={() => openChat()}
        />
        <IconButton
          icon={Settings}
          color="onScene"
          label={t('Settings')}
          onTap={() => navigate({ view: 'settings' })}
        />
      </view>
    </view>
  )
}

export function Home() {
  const { isPending, error, retry, ...model } = useHome()
  const { Scene } = useTheme()
  const refresh = useRefresh(openFeeds)
  const trouble = useTrouble(home)
  const { data: feeds } = useData('feeds.list')
  const hasFeeds = (feeds?.feeds.length ?? 0) > 0
  const isEmpty = !isPending && !error && model.latest.length === 0
  return (
    <view className="relative h-full overflow-hidden bg-bg">
      <Scene />
      {isPending || error || isEmpty ? (
        <view className="flex h-full flex-col">
          <Top />
          <view className="flex-1 bg-panel">
            {isPending ? <Loading /> : null}
            {error ? <Problem error={error} retry={retry} /> : null}
            {isEmpty && trouble ? trouble : null}
            {isEmpty && !trouble ? (
              <Empty
                title={t(hasFeeds ? 'Nothing here yet' : 'You have no feeds yet')}
                text={t(
                  hasFeeds
                    ? 'Articles appear here as soon as your feeds have some.'
                    : 'Follow a few websites, and their new articles appear here.',
                )}
              >
                <Button look="solid" onTap={() => navigate({ view: 'feeds', id: 'discover' })}>
                  {t('Discover feeds')}
                </Button>
                {hasFeeds ? (
                  <Button onTap={() => void refresh()}>{t('Check for new articles')}</Button>
                ) : null}
              </Empty>
            ) : null}
          </view>
        </view>
      ) : (
        <FrontPage home={model} />
      )}
    </view>
  )
}

function FrontPage({ home: model }: { home: HomeModel }) {
  const { insets } = around.use()
  const { Front, pick } = useTheme()
  const refresh = useRefresh(openFeeds)
  useWayUp(up)
  const { outlets, handlers, show, settings } = useRows(home)
  const client = useClient()
  // The bar for reading aloud lies above the tabs.
  const isReading = Boolean(speech.use())
  const newer = useNewer(homeInput, model.latest[0], settings?.order !== 'oldest', model.latest)
  const veil = useMainThreadRef<MainThread.Element>(null)
  const { lines, picks } = useMemo(() => {
    const { take, rest } = places(model)
    const picks = pick(model, take)
    return { picks, lines: linesOf(rest(), true) }
  }, [model, pick])

  // The page moves below the bar of Android, so its symbols get a quiet ground once that happens.
  function onScroll(event: Scrolled) {
    'main thread'
    const part = Math.min(1, Math.max(0, (event.detail.scrollTop - 30) / 60))
    veil.current?.setStyleProperties({ opacity: String(part) })
  }

  return (
    <>
      <Refreshable onRefresh={() => refresh()}>
        <list
          id={listId}
          className="h-full w-full"
          list-type="single"
          span-count={1}
          scroll-orientation="vertical"
          lower-threshold-item-count={12}
          preload-buffer-count={4}
          bindscrolltolower={() => model.loadMore()}
          main-thread:bindscroll={onScroll}
        >
          <list-item
            key="front"
            item-key="front"
            full-span={true}
            estimated-main-axis-size-px={1700}
          >
            <Top />
            <Front home={model} picks={picks} />
          </list-item>
          {lines.map(({ key, day, article }) => (
            <list-item
              key={key}
              item-key={key}
              full-span={true}
              recyclable={true}
              estimated-main-axis-size-px={article ? 116 : 44}
            >
              {article ? (
                <Row
                  article={article}
                  outlet={outlets.get(article.feedId)}
                  show={show}
                  fresh={model.isFresh(article)}
                  alert={model.isAlert(article)}
                  underDay
                  {...handlers}
                />
              ) : (
                <Day name={day ?? ''} />
              )}
            </list-item>
          ))}
          <list-item key="end" item-key="end" full-span={true}>
            <view className="flex flex-col items-center bg-panel pt-5">
              {model.hasMore ? <Spinner /> : null}
              <Below />
            </view>
          </list-item>
        </list>
      </Refreshable>
      <view
        main-thread:ref={veil}
        className="absolute top-0 right-0 left-0 bg-veil"
        style={{ height: `${insets.top}px`, opacity: 0 }}
        user-interaction-enabled={false}
      />
      <Newer
        className={cx('appear', isReading ? 'bottom-20' : 'bottom-3')}
        count={newer}
        onTap={() => {
          up()
          void renewHome(client).catch(() => {})
        }}
      />
    </>
  )
}
