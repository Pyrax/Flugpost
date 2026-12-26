import {
  amountOf,
  foundAbout,
  foundTitle,
  type Language,
  languageFrom,
  type Source,
  type useAddFeed,
  useSource,
  useSources,
} from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { isAboutMail, isMailAddress, mailWindow } from '@flugpost/app/mail'
import type { FeedCandidate } from '@flugpost/core'
import { CircleAlert } from 'lucide-react'
import { useState } from 'react'
import { smooth } from '../app/platform.ts'
import { leadTo } from '../app/router.ts'
import { Button, cx, Dialog, Field } from '../ui/index.tsx'
import { PackagesDialog, usePackageFile } from './Packages.tsx'

export const openFeed = (id: string) => leadTo({ view: 'feed', id })

/** An answer may come up below the edge of the screen, or behind the button of the first start. */
const glideTo = (element: HTMLElement | null) => {
  element?.scrollIntoView({ block: 'nearest', behavior: smooth() })
}
/** While someone types, the next letter would end a movement. */
const jumpTo = (element: HTMLElement | null) => {
  element?.scrollIntoView({ block: 'nearest' })
}

/** Services such as YouTube, Bluesky or GitHub, where a name is enough to follow something. */
export function Sources({ query, language }: { query: string; language: Language }) {
  const sources = useSources(query)
  const [all, setAll] = useState(false)
  const packages = usePackageFile()
  const hasMail = !query || isAboutMail(query)
  if (sources.length === 0 && !hasMail) return null
  const isAll = all || Boolean(query)
  return (
    <section className="grid gap-3" data-all={isAll}>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="head text-xl">{t('Follow by name')}</h2>
        {!query && (
          <button type="button" className="link" onClick={() => setAll(!all)}>
            {all ? t('Show fewer') : t('Show all {n}', { n: sources.length + 1 })}
          </button>
        )}
      </div>
      <Services
        sources={isAll ? sources : sources.filter(({ isPopular }) => isPopular)}
        hasMail={hasMail}
        address={isMailAddress(query) ? query.trim() : undefined}
        language={language}
        open={openFeed}
      />
      {(!query || sources.some(({ group }) => group === 'Development')) && (
        <p className="packages text-muted text-sm">
          {t('Building something? Follow the new versions of all its packages.')}{' '}
          <button type="button" className="link text-start" onClick={() => void packages.load()}>
            {t('Choose its package.json, SBOM or requirements.txt')}
          </button>
        </p>
      )}
      <PackagesDialog packages={packages} />
    </section>
  )
}

/** Whoever types “youtube” where an address belongs finds the way to a channel below it. */
export function ServicesFor({
  text,
  ...where
}: Pick<Where, 'open' | 'onAdded'> & { text: string }) {
  const name = text.trim().toLowerCase()
  const sources = useSources().filter((source) => source.name.toLowerCase().includes(name))
  // The first screen has no window for it yet.
  const hasMail = Boolean(where.open) && isAboutMail(text)
  if (name.length < 3 || (sources.length === 0 && !hasMail)) return null
  return (
    <div ref={jumpTo} className="grid gap-2">
      <p className="text-muted text-sm">{t('Follow by name')}</p>
      <Services
        sources={sources}
        hasMail={hasMail}
        address={isMailAddress(text) ? text.trim() : undefined}
        language={languageFrom(navigator.languages)}
        {...where}
      />
    </div>
  )
}

/** For words that are no outlet: the press writes about everything. */
export function NewsAbout({ finder, ...where }: Where & { finder: ReturnType<typeof useAddFeed> }) {
  const source = useSources().find(({ id }) => id === 'google-news')
  const [isOpen, setOpen] = useState(false)
  const name = finder.text.trim()
  if (!source) return null
  return (
    <>
      <Button className="max-w-full justify-self-start" onClick={() => setOpen(true)}>
        <span className="wrap-anywhere min-w-0 whitespace-normal">
          {t('Follow “{name}” on Google News', { name })}
        </span>
      </Button>
      {isOpen && (
        <Dialog title={source.name} open onClose={() => setOpen(false)}>
          <SourceForm
            source={source}
            start={name}
            {...where}
            onDone={() => {
              finder.setText('')
              where.onAdded?.()
            }}
          />
        </Dialog>
      )}
    </>
  )
}

interface Where {
  language: Language
  /** Where a new feed can be opened. */
  open?: (id: string) => void
  onAdded?: () => void
}

/** One button for each service. It asks what to follow there. A mailbox has a window of its own. */
function Services({
  sources,
  hasMail,
  address,
  ...where
}: Where & { sources: Source[]; hasMail: boolean; address?: string }) {
  const [chosen, setChosen] = useState<Source>()
  const close = () => setChosen(undefined)
  return (
    <div className="services">
      {hasMail && (
        <button
          type="button"
          className="service"
          title={t('Newsletters and other emails of your choice')}
          onClick={() => mailWindow.set({ address, isConnecting: Boolean(address) })}
        >
          {t('Emails')}
        </button>
      )}
      {sources.map((source) => (
        <button
          key={source.id}
          type="button"
          className="service"
          title={t(source.about)}
          onClick={() => setChosen(source)}
        >
          {source.name}
        </button>
      ))}
      {chosen && (
        <Dialog title={chosen.name} open onClose={close}>
          <SourceForm
            source={chosen}
            {...where}
            onDone={() => {
              close()
              where.onAdded?.()
            }}
          />
        </Dialog>
      )}
    </div>
  )
}

function SourceForm({
  source,
  language,
  open,
  start,
  onDone,
}: Omit<Where, 'onAdded'> & { source: Source; start?: string; onDone: () => void }) {
  const finder = useSource(source, language, open, start)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <p className="text-muted leading-relaxed">{t(source.about)}</p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (event) => {
          event.preventDefault()
          if (await finder.find()) onDone()
        }}
      >
        <Field
          className="min-w-[min(13rem,100%)] flex-1"
          label={t(source.label)}
          placeholder={source.example}
          value={finder.text}
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => finder.setText(event.target.value)}
        />
        <Button look="solid" type="submit" busy={finder.busy} disabled={!finder.text.trim()}>
          {t('Follow')}
        </Button>
      </form>
      <Found finder={finder} onAdded={onDone} />
      {source.note && <p className="hint">{t(source.note)}</p>}
    </div>
  )
}

/** Why an address or a name leads nowhere. */
export const Trouble = ({ text }: { text: string }) => (
  <p
    ref={glideTo}
    role="alert"
    className="wrap-anywhere flex scroll-mb-28 items-start gap-2 text-[0.9375rem] text-alert"
  >
    <CircleAlert className="mt-0.5 size-4 flex-none" /> {text}
  </p>
)

/** What a search for feeds found, or why it found nothing. */
export function Found({
  finder: { found, problem, adding, add },
  onAdded,
}: {
  finder: ReturnType<typeof useAddFeed>
  onAdded?: () => void
}) {
  if (problem) return <Trouble text={problem} />
  if (!found) return null
  return (
    <div ref={glideTo} className="scroll-mb-28">
      <FoundFeeds
        title={foundTitle(found)}
        feeds={found}
        action={t('Add')}
        busy={adding}
        onChoose={async (feed) => {
          if (await add(feed)) onAdded?.()
        }}
      />
    </div>
  )
}

/** How much a loud feed sends, in a line of its own. */
export function Amount({ feed }: { feed: Parameters<typeof amountOf>[0] }) {
  const text = amountOf(feed)
  return text ? <span className="block text-ink text-sm">{text}</span> : null
}

/** Feeds of a website, to choose one. `busy` is the address of the one that was chosen. */
export function FoundFeeds({
  title,
  feeds,
  action,
  busy,
  onChoose,
}: {
  title: string
  feeds: FeedCandidate[]
  action: string
  busy: string | undefined
  onChoose: (feed: FeedCandidate) => Promise<void>
}) {
  return (
    <div className="rounded-ui border border-line">
      <p className="px-4 pt-3 pb-1 font-semibold text-[0.9375rem]">{title}</p>
      {feeds.map((feed) => (
        <div
          key={feed.url}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-line px-4 py-2.5 not-first:border-t"
        >
          <div className="min-w-0 flex-1 basis-32">
            <div className="truncate font-medium">{feed.title}</div>
            <div className={cx('text-muted text-sm', !feed.isPage && 'truncate')}>
              {foundAbout(feed, feeds)}
            </div>
            <Amount feed={feed} />
          </div>
          <Button
            small
            busy={busy === feed.url}
            disabled={Boolean(busy)}
            onClick={() => void onChoose(feed)}
          >
            {action}
          </Button>
        </div>
      ))}
    </div>
  )
}
