import { useData, useRun } from '@flugpost/app/data'
import { useBringBack, useNewAddress, useSetAside, useUnsubscribe } from '@flugpost/app/feeds'
import { plural, shortTime, t } from '@flugpost/app/language'
import { offlineLine, useRefresh, useVisit } from '@flugpost/app/lists'
import type { Feed } from '@flugpost/core'
import { CircleAlert, Ellipsis, ExternalLink, Trash2, Undo2 } from 'lucide-react'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { leavePage } from '../app/router.ts'
import { drawn } from '../app/wait.ts'
import { FeedIcon } from '../reading/Tree.tsx'
import { Button, cx, Dialog, Empty, Field, Spinner } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { FoundFeeds, Trouble } from './Sources.tsx'

export const lastArticle = ({ lastArticleAt }: Feed) =>
  lastArticleAt
    ? t('Last article {time}', { time: shortTime(lastArticleAt) })
    : t('No articles yet')

const Notice = ({ actions, children }: { actions: ReactNode; children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-ui bg-alert-fill px-4 py-3 text-[0.9375rem] text-on-alert-fill">
    <p className="flex flex-1 basis-56 items-start gap-2">
      <CircleAlert className="mt-0.5 size-4 flex-none" />
      <span>{children}</span>
    </p>
    <div className="flex gap-2">{actions}</div>
  </div>
)

/** Says how many feeds do not work, and offers to clean up. */
export function BrokenFeeds({ feeds }: { feeds: Feed[] }) {
  const refresh = useRefresh()
  const [isOpen, setOpen] = useState(false)
  const gone = feeds.filter(({ isGone }) => isGone).length
  const others = feeds.length - gone
  if (feeds.length === 0) return null
  return (
    <>
      <Notice
        actions={
          <>
            <Button small onClick={() => setOpen(true)}>
              {t('Show')}
            </Button>
            <Button small onClick={() => void refresh()}>
              {t('Try again')}
            </Button>
          </>
        }
      >
        {gone > 0 && plural(gone, '{n} feed no longer exists.', '{n} feeds no longer exist.')}{' '}
        {others > 0 &&
          (offlineLine() ??
            plural(others, '{n} feed could not be loaded.', '{n} feeds could not be loaded.'))}
      </Notice>
      {isOpen && <CleanUp feeds={feeds} onClose={() => setOpen(false)} />}
    </>
  )
}

const useFeed = (id: string) => useData('feeds.list').data?.feeds.find((feed) => feed.id === id)

/** For the page of a feed that sends nothing any more. Its old articles stand below, so nobody would notice. */
export function StoppedFeed({ id }: { id: string }) {
  const feed = useFeed(id)
  if (!feed?.isGone) return null
  return (
    <div className="px-5 pt-3 pb-1">
      <Notice actions={<FindFeed id={id} small />}>{feed.error}</Notice>
    </div>
  )
}

/** Emails and the feeds of a group have no address that the person could change. */
export function FindFeed({ id, small }: { id: string; small?: boolean }) {
  const feed = useFeed(id)
  const [isOpen, setOpen] = useState(false)
  if (!feed || feed.mail || feed.groupId) return null
  return (
    <>
      <Button small={small} onClick={() => setOpen(true)}>
        {t('Look for a new address')}
      </Button>
      {isOpen && <NewAddress feed={feed} onClose={() => setOpen(false)} />}
    </>
  )
}

/**
 * For the page of a feed that is not followed. A bookmark leads there with the name of its outlet, and the link of
 * someone else on the server to a feed that this person never had.
 */
export function LeftFeed({ id }: { id: string }) {
  const run = useRun()
  const visit = useVisit()
  const aside = useData('feeds.list').data?.aside?.find((feed) => feed.id === id)
  const follow = async () => {
    if ((await run('feeds.restore', { id })) !== false) void visit(id)
  }
  return (
    <Empty
      title={
        aside ? t('{name} is set aside', { name: aside.title }) : t('You do not follow this feed')
      }
      action={
        <Button look="solid" onClick={() => void follow()}>
          {t(aside ? 'Bring back' : 'Follow it again')}
        </Button>
      }
    >
      {t(
        aside
          ? 'Your bookmarks and notes from it are kept.'
          : 'If you followed it before, your bookmarks and notes from it are kept.',
      )}
    </Empty>
  )
}

function CleanUp({ feeds, onClose }: { feeds: Feed[]; onClose: () => void }) {
  const remove = useUnsubscribe()
  const setAside = useSetAside()
  const own = feeds.filter(({ groupId }) => !groupId)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(own.filter(({ isGone }) => isGone).map(({ id }) => id)),
  )
  const picked = own.filter(({ id }) => chosen.has(id))
  const choose = (list: Feed[], isOn: boolean) => {
    const next = new Set(chosen)
    for (const { id } of list) isOn ? next.add(id) : next.delete(id)
    setChosen(next)
  }
  const leave = (how: typeof remove) => {
    onClose()
    void how(...picked)
  }

  const group = (title: string, hint: string, list: Feed[]) => {
    const free = list.filter(({ groupId }) => !groupId)
    return (
      list.length > 0 && (
        <fieldset className="min-w-0">
          <legend className="sr-only">{title}</legend>
          <label className="flex items-start gap-3 border-line border-b pb-2">
            <input
              type="checkbox"
              className="mt-1 size-4 flex-none accent-accent pointer-coarse:mt-0.5 pointer-coarse:size-5"
              disabled={free.length === 0}
              checked={free.length > 0 && free.every(({ id }) => chosen.has(id))}
              onChange={(event) => choose(free, event.target.checked)}
            />
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="hint block">{hint}</span>
            </span>
          </label>
          {list.map((feed) => (
            <label key={feed.id} className="flex items-start gap-3 py-2">
              <input
                type="checkbox"
                className="mt-1 size-4 flex-none accent-accent pointer-coarse:mt-0.5 pointer-coarse:size-5"
                disabled={Boolean(feed.groupId)}
                checked={chosen.has(feed.id)}
                onChange={(event) => choose([feed], event.target.checked)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{feed.title}</span>
                <span className="hint block">
                  {feed.groupId ? t('Assigned by your administrator') : feed.error}{' '}
                  {feed.lastArticleAt && `${lastArticle(feed)}.`}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )
    )
  }

  return (
    <Dialog title={t('Feeds that do not work')} open onClose={onClose}>
      {group(
        t('No longer there'),
        t('The feed or its whole website is gone.'),
        feeds.filter(({ isGone }) => isGone),
      )}
      {group(
        t('Perhaps only for now'),
        t('These often come back on their own.'),
        feeds.filter(({ isGone }) => !isGone),
      )}
      <p className="hint">
        {t(
          'A feed that is set aside is no longer checked, and waits below your feeds until you find its new address. Bookmarks and notes stay either way.',
        )}
      </p>
      <div className="dialog-end flex-wrap items-center gap-2">
        <span className="me-auto text-muted text-sm">{t('{n} chosen', { n: picked.length })}</span>
        <Button disabled={picked.length === 0} onClick={() => leave(remove)}>
          {t('Unsubscribe')}
        </Button>
        <Button look="solid" disabled={picked.length === 0} onClick={() => leave(setAside)}>
          {t('Set aside')}
        </Button>
      </div>
    </Dialog>
  )
}

/** The line of a feed. When it leaves with the focus, the keyboard goes on in the line that takes its place. */
export function FeedLine({ className, children }: { className?: string; children: ReactNode }) {
  const line = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const buttons = (of?: Element | null) => [
      ...(of?.querySelectorAll<HTMLElement>('a, button') ?? []),
    ]
    const here = line.current
    return () => {
      const at = buttons(here).indexOf(document.activeElement as HTMLElement)
      const next = here?.nextElementSibling ?? here?.previousElementSibling
      if (at >= 0) void drawn().then(() => buttons(next)[at]?.focus({ preventScroll: true }))
    }
  }, [])
  return (
    <div ref={line} className={cx('feed-row', className)}>
      {children}
    </div>
  )
}

/** The feeds that have a pause or wait for a new address. */
export function AsideFeeds({ feeds, onLook }: { feeds: Feed[]; onLook: (feed: Feed) => void }) {
  const remove = useUnsubscribe()
  const bringBack = useBringBack()
  if (feeds.length === 0) return null
  return (
    <section>
      <div className="border-line border-b pb-2.5">
        <h2 className="head text-xl">{t('Set aside')}</h2>
        <p className="hint">{t('These are not checked, and appear nowhere else.')}</p>
      </div>
      {feeds.map((feed) => (
        <FeedLine key={feed.id}>
          <FeedIcon feed={feed} className="!size-5" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{feed.title}</div>
            <div className="truncate text-muted text-sm">{feed.error ?? lastArticle(feed)}</div>
          </div>
          {/* One that worked until its pause needs no new address. */}
          <Button small onClick={() => (feed.error ? onLook(feed) : void bringBack(feed))}>
            {t('Bring back')}
          </Button>
          <Menu
            label={t('Options for {name}', { name: feed.title })}
            trigger={<Ellipsis className="size-5" />}
            items={[
              {
                label: t('Unsubscribe'),
                icon: <Trash2 />,
                danger: true,
                run: () => void remove(feed),
              },
            ]}
          />
        </FeedLine>
      ))}
    </section>
  )
}

/** Looks for the feed on its own, and takes an address that someone found elsewhere. */
export function NewAddress({ feed, onClose }: { feed: Feed; onClose: () => void }) {
  const { found, busy, problem, bringBack, use } = useNewAddress(feed, (moved) => {
    onClose()
    if (moved) leavePage(feed.id, moved.id)
  })
  const [url, setUrl] = useState('')
  const website = feed.siteUrl ?? new URL('/', feed.url).href
  return (
    <Dialog title={feed.title} open onClose={onClose}>
      <p className="hint break-all">{t('Old address: {url}', { url: feed.url })}</p>
      {!found && (
        <p role="status" className="flex items-center gap-3 text-muted">
          <Spinner /> {t('Trying its address again and looking at its website')}
        </p>
      )}
      {found?.works && <p>{t('This feed works again.')}</p>}
      {found && !found.works && found.feeds.length === 0 && (
        <p>{t('Neither the feed nor a new address was found.')}</p>
      )}
      {found && found.feeds.length > 0 && (
        <FoundFeeds
          title={t('This is on its website now:')}
          feeds={found.feeds}
          action={t('Use this one')}
          busy={busy}
          onChoose={(entry) => use(entry.url)}
        />
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void use(url)
        }}
      >
        <Field
          className="flex-1"
          label={t('New address')}
          placeholder={t('Website or feed')}
          autoCapitalize="none"
          spellCheck={false}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Button type="submit" busy={busy === url} disabled={!url.trim() || Boolean(busy)}>
          {t('Use')}
        </Button>
      </form>
      {problem && <Trouble text={problem} />}
      <div className="flex flex-wrap justify-end gap-2">
        <a className="button button-line" href={website} target="_blank" rel="noopener noreferrer">
          <ExternalLink className="size-4" /> {t('Open the website')}
        </a>
        <Button look={found?.works ? 'solid' : 'line'} onClick={() => void bringBack()}>
          <Undo2 className="size-4" />
          {t(feed.isAside ? 'Bring back as it was' : 'Check now')}
        </Button>
      </div>
    </Dialog>
  )
}
