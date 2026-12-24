import { useData, useRun } from '@flugpost/app/data'
import { useUnsubscribe } from '@flugpost/app/feeds'
import { number, plural, shortTime, t } from '@flugpost/app/language'
import { useRefresh } from '@flugpost/app/lists'
import type { Feed, Folder } from '@flugpost/core'
import {
  ChartColumn,
  Download,
  Ellipsis,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  Rss,
  Trash2,
  Upload,
} from 'lucide'
import { useState } from 'react'
import { useOpmlFiles } from '../files.ts'
import { FeedIcon } from '../reading/FeedIcon.tsx'
import { navigate } from '../router.ts'
import { Page } from '../ui/form.tsx'
import { Button, cx, Empty, Field, Icon, IconButton, Loading, Problem, Tap } from '../ui/index.tsx'
import { ask, openSheet } from '../ui/sheet.tsx'

const add = () => navigate({ view: 'feeds', id: 'discover' })

export function Feeds() {
  const { data, error } = useData('feeds.list')
  const opml = useOpmlFiles()
  const refresh = useRefresh()
  const [filter, setFilter] = useState('')
  const more = () =>
    openSheet({
      title: t('Feeds'),
      items: [
        {
          label: t('Statistics'),
          about: t('Which feeds are worth your time'),
          icon: ChartColumn,
          run: () => navigate({ view: 'feeds', id: 'statistics' }),
        },
        {
          label: t('New folder'),
          icon: FolderPlus,
          run: () => navigate({ view: 'feeds', id: 'folder' }),
        },
        { label: t('Check for new articles'), icon: RefreshCw, run: () => void refresh() },
        'line',
        {
          label: t('Import feeds'),
          about: t('OPML file'),
          icon: Upload,
          run: () => void opml.load(),
        },
        {
          label: t('Export feeds'),
          about: t('OPML file'),
          icon: Download,
          run: () => void opml.save(),
        },
      ],
    })

  const words = filter.trim().toLowerCase()
  const matches =
    data?.feeds.filter(({ title, url }) => `${title} ${url}`.toLowerCase().includes(words)) ?? []
  const broken = data?.feeds.filter(({ error }) => error).length ?? 0
  const alone = matches.filter(({ folderId }) => !folderId)

  return (
    <Page
      title={t('Feeds')}
      actions={
        <>
          <IconButton
            icon={Plus}
            color="onScene"
            size={24}
            label={t('Discover feeds')}
            onTap={add}
          />
          <IconButton icon={Ellipsis} color="onScene" label={t('More')} onTap={more} />
        </>
      }
    >
      {error && !data ? <Problem error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      {data?.feeds.length === 0 ? (
        <Empty
          title={t('No feeds yet')}
          text={t('Pick from well-known feeds, or bring your feeds from another reader.')}
        >
          <Button look="solid" onTap={add}>
            {t('Discover feeds')}
          </Button>
          <Button onTap={() => void opml.load()}>{t('Import from another reader')}</Button>
        </Empty>
      ) : null}
      {(data?.feeds.length ?? 0) > 12 ? (
        <view className="px-5 pt-4">
          <Field value={filter} onChange={setFilter} placeholder={t('Filter your feeds')} />
        </view>
      ) : null}
      {broken > 0 && !words ? (
        <view className="mx-5 mt-4 rounded-ui bg-alert-fill px-4 py-3">
          <text className="text-on-alert-fill text-sm leading-snug">
            {plural(broken, '{n} feed could not be loaded.', '{n} feeds could not be loaded.')}
          </text>
        </view>
      ) : null}
      {data?.folders.map((folder) => {
        const feeds = matches.filter(({ folderId }) => folderId === folder.id)
        if (words && feeds.length === 0) return null
        return (
          <view key={folder.id} className="flex flex-col">
            <FolderHead
              folder={folder}
              unread={feeds.reduce((sum, feed) => sum + feed.unread, 0)}
            />
            {feeds.map((feed) => (
              <FeedLine key={feed.id} feed={feed} />
            ))}
            {feeds.length === 0 ? (
              <text className="px-5 py-3 text-muted text-sm">{t('This folder is empty.')}</text>
            ) : null}
          </view>
        )
      })}
      {alone.length > 0 ? (
        <view className="flex flex-col">
          {data?.folders.length ? (
            <view className="border-line border-b px-5 pt-7 pb-2.5">
              <text className="font-head text-ink text-xl leading-head">
                {t('Without a folder')}
              </text>
            </view>
          ) : null}
          {alone.map((feed) => (
            <FeedLine key={feed.id} feed={feed} />
          ))}
        </view>
      ) : null}
    </Page>
  )
}

const Unread = ({ count }: { count: number }) =>
  count > 0 ? <text className="text-muted text-sm">{number(count)}</text> : null

function FolderHead({ folder, unread }: { folder: Folder; unread: number }) {
  const run = useRun()
  const { id, name } = folder
  const options = () =>
    openSheet({
      title: name,
      items: [
        {
          label: t('Edit'),
          icon: Pencil,
          run: () => navigate({ view: 'feeds', id: `folder ${id}` }),
        },
        {
          label: t('Delete the folder'),
          icon: Trash2,
          danger: true,
          run: () =>
            ask(
              t('Delete the folder {name}?', { name }),
              t('Its feeds stay. They move out of the folder.'),
              {
                label: t('Delete the folder'),
                danger: true,
                run: () => void run('folders.remove', { id }),
              },
            ),
        },
      ],
    })
  return (
    <view className="flex flex-row items-end border-line border-b pt-5 pr-2 pl-5">
      <Tap
        role="link"
        onTap={() => navigate({ view: 'folder', id })}
        onHold={options}
        className="flex min-w-0 flex-1 flex-row items-center gap-3 pt-2 pb-2.5"
      >
        <text
          className="min-w-0 flex-1 font-head text-ink text-xl leading-head"
          text-maxline="1"
          accessibility-traits="header"
        >
          {name}
        </text>
        <Unread count={unread} />
      </Tap>
      <IconButton
        icon={Ellipsis}
        color="muted"
        label={t('Options for {name}', { name })}
        onTap={options}
      />
    </view>
  )
}

function FeedLine({ feed }: { feed: Feed }) {
  const refresh = useRefresh()
  const unsubscribe = useUnsubscribe()
  const { id, title } = feed
  const options = () =>
    openSheet({
      title,
      items: [
        { label: t('Show the articles'), icon: Rss, run: () => navigate({ view: 'feed', id }) },
        {
          label: t('Edit'),
          icon: Pencil,
          run: () => navigate({ view: 'feeds', id: `edit ${id}` }),
        },
        { label: t('Check now'), icon: RefreshCw, run: () => void refresh(id) },
        {
          label: t('Unsubscribe'),
          icon: Trash2,
          danger: true,
          disabled: Boolean(feed.groupId),
          about: feed.groupId ? t('Assigned by your administrator') : undefined,
          run: () => void unsubscribe(feed),
        },
      ],
    })
  return (
    <view className="ml-5 flex flex-row items-center border-line border-b pr-2">
      <Tap
        role="link"
        onTap={() => navigate({ view: 'feed', id })}
        onHold={options}
        className="flex min-w-0 flex-1 flex-row items-center gap-3.5 py-2.5"
      >
        <FeedIcon feed={feed} />
        <view className="flex min-w-0 flex-1 flex-col gap-0.5">
          <text className="text-base text-ink leading-snug" text-maxline="1">
            {title}
          </text>
          <text
            className={cx('text-sm leading-snug', feed.error ? 'text-alert' : 'text-muted')}
            text-maxline="2"
          >
            {feed.error ??
              (feed.lastArticleAt
                ? t('Last article {time}', { time: shortTime(feed.lastArticleAt) })
                : t('No articles yet'))}
          </text>
        </view>
        <Unread count={feed.unread} />
      </Tap>
      <Tap
        label={t('Options for {name}', { name: title })}
        onTap={options}
        className="flex h-11 w-11 items-center justify-center"
      >
        <Icon icon={Ellipsis} color="muted" size={19} />
      </Tap>
    </view>
  )
}
