import {
  type FeedTopic,
  type Language,
  languageFrom,
  languageNames,
  useFirstFeeds,
} from '@flugpost/app/feeds'
import { plural, t } from '@flugpost/app/language'
import { useVisit } from '@flugpost/app/lists'
import { toasts } from '@flugpost/app/toast'
import { languages } from '@flugpost/core'
import { ArrowLeft, ArrowRight, RefreshCw, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { platform } from '../app/platform.ts'
import { navigate, readRoute, useLayer } from '../app/router.ts'
import { useShell } from '../app/shell.ts'
import { play } from '../app/sound.ts'
import type { ThemeModule } from '../themes/types.ts'
import { Button, cx, Segments } from '../ui/index.tsx'
import { AddFeed } from './AddFeed.tsx'
import { useOpmlFiles } from './FeedsMenu.tsx'
import { OpenedFile } from './Opened.tsx'
import { Amount } from './Sources.tsx'
import { ThemePicker } from './settings/Appearance.tsx'
import { takeFocus } from './settings/parts.tsx'

/** Two questions, both can be left as they are: what to read, and how it should look. */
export function Welcome({
  theme: { Scene },
  onDone,
  onSync,
}: {
  theme: ThemeModule
  onDone: () => void
  onSync: () => void
}) {
  const [step, setStep] = useState<'feeds' | 'look'>('feeds')
  useLayer(step === 'look', () => setStep('feeds'))
  // Lives here, so that whoever comes back finds the topics as they were.
  const feeds = useFirstFeeds(languageFrom(navigator.languages))
  useShell(true)
  const visit = useVisit()
  return (
    <div className="app" data-view="welcome" data-kind="welcome">
      <Scene view="settings" reading={false} />
      <header className="top">
        <span className="brand">Flugpost</span>
      </header>
      {/* A new page for each step, so that the second one starts at its top. */}
      <main key={step} className="main page !pb-0 scroll-pb-28">
        <div className="page-inner panel page-panel mb-10 !max-w-3xl max-md:mb-0 max-md:!pb-3">
          {step === 'feeds' ? (
            <ChooseFeeds
              feeds={feeds}
              onNext={() => {
                void visit()
                void feeds.tidy()
                toasts.set([])
                setStep('look')
              }}
              onSync={onSync}
            />
          ) : (
            <Step
              title={t('Choose a look')}
              about={t(
                'Each theme has its own place, layout and sounds. You can change it at any time.',
              )}
              back={
                <Button onClick={() => setStep('feeds')}>
                  <ArrowLeft className="size-4" /> {t('Back')}
                </Button>
              }
              action={
                <Button
                  look="solid"
                  onClick={({ detail }) => {
                    // The second half of a double click on the button before, which was in the same place.
                    if (detail > 1) return
                    play('news')
                    onDone()
                    // Home is already the page behind this one, and one step back from there leaves the app.
                    if (readRoute().view !== 'home') navigate({ view: 'home' })
                  }}
                >
                  {t('Start reading')} <ArrowRight className="size-4" />
                </Button>
              }
            >
              <ThemePicker />
            </Step>
          )}
        </div>
      </main>
    </div>
  )
}

function Step({
  title,
  about,
  children,
  back,
  action,
}: {
  title: string
  about: string
  children: ReactNode
  back?: ReactNode
  action: ReactNode
}) {
  return (
    <div className="grid gap-6">
      <div>
        <h1 ref={takeFocus} tabIndex={-1} className="head text-4xl outline-none">
          {title}
        </h1>
        <p className="mt-2 text-muted leading-relaxed">{about}</p>
      </div>
      {children}
      <div className="sticky bottom-0 -mx-1 -mb-3 flex justify-end gap-1 border-line border-t bg-panel px-1 max-md:-mx-5 max-md:px-5 pt-4 pb-[calc(0.75rem+var(--inset-bottom))]">
        {back}
        <span className="flex-1" />
        {action}
      </div>
    </div>
  )
}

/** More than these are too many to read for someone who only wants to start. The others wait behind a button. */
const manyTopics = 12

function ChooseFeeds({
  feeds,
  onNext,
  onSync,
}: {
  feeds: ReturnType<typeof useFirstFeeds>
  onNext: () => void
  onSync: () => void
}) {
  const opml = useOpmlFiles()
  const { count, hasFeeds, others, chosen } = feeds
  const [hasAll, setAll] = useState(false)
  const isShown = (topic: FeedTopic, index: number) =>
    hasAll || index < manyTopics || chosen.includes(topic)
  return (
    <Step
      title={t('What do you want to read?')}
      about={t(
        'Websites announce their new articles in a feed, and Flugpost collects them. Pick a few topics to start with. You can add any website later.',
      )}
      action={
        <Button
          look={count === 0 && !hasFeeds ? 'line' : 'solid'}
          busy={feeds.busy}
          onClick={async () => (count === 0 || (await feeds.add())) && onNext()}
        >
          {count > 0
            ? plural(count, 'Add {n} feed', 'Add {n} feeds')
            : hasFeeds
              ? t('Continue')
              : t('Continue without feeds')}
          <ArrowRight className="size-4" />
        </Button>
      }
    >
      {platform().kind === 'browser' && (
        <div className="grid justify-items-start gap-3 rounded-ui border border-line px-4 py-3.5">
          <div>
            <h2 className="head text-xl">{t('Do you have Flugpost on your phone or computer?')}</h2>
            <p className="mt-1 leading-relaxed">
              {t(
                'Connect the storage that it syncs with, such as Dropbox. Your feeds and news then come from there. Without an app, only a few websites let this page read them.',
              )}
            </p>
          </div>
          <Button onClick={onSync}>
            <RefreshCw className="size-4" /> {t('Connect your storage')}
          </Button>
        </div>
      )}
      <Segments<Language>
        label={t('Language')}
        value={feeds.language}
        options={languages.map((code) => [code, languageNames[code]])}
        onChange={feeds.setLanguage}
        className="segments-tabs justify-self-start max-[520px]:justify-self-stretch"
      />
      <div className="flex flex-wrap gap-2">
        {feeds.topics.filter(isShown).map((topic) => {
          const on = chosen.includes(topic)
          return (
            <button
              key={topic}
              type="button"
              aria-pressed={on}
              className={cx('topic', on && 'topic-on')}
              onClick={() => {
                play('move')
                feeds.toggleTopic(topic)
              }}
            >
              {t(topic)}
            </button>
          )
        })}
        {feeds.topics.length > manyTopics && (
          <button
            type="button"
            aria-expanded={hasAll}
            className="link min-h-[2.6rem] px-2"
            onClick={() => setAll(!hasAll)}
          >
            {hasAll ? t('Fewer topics') : t('More topics')}
          </button>
        )}
      </div>
      {feeds.groups.map(({ topic, feeds: list }) => (
        <fieldset key={topic}>
          <legend className="head text-xl">{t(topic)}</legend>
          <div className="mt-1.5 grid gap-x-8 sm:grid-cols-2">
            {list.map((feed) => (
              <label key={feed.url} className="flex items-start gap-3 py-2">
                <input
                  type="checkbox"
                  className="mt-1 size-4 flex-none accent-accent pointer-coarse:mt-0.5 pointer-coarse:size-5"
                  checked={feeds.isOn(feed.url)}
                  onChange={() => feeds.toggleFeed(feed.url)}
                />
                <span className="min-w-0">
                  <span className="block font-medium">{feed.title}</span>
                  <span className="block text-muted text-sm leading-snug">
                    {feed.about}
                    <Amount feed={feed} />
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="grid gap-3 border-line border-t pt-5">
        <h2 className="head text-xl">{t('Or add a website you already know')}</h2>
        <AddFeed stay />
        <OpenedFile />
        {others.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-full">{t('You follow:')}</span>
            {others.slice(0, 30).map((feed) => (
              <button
                key={feed.id}
                type="button"
                className="topic topic-small"
                aria-label={t('Unsubscribe from {what}', { what: feed.title })}
                onClick={() => void feeds.remove(feed)}
              >
                {feed.title} <X className="size-4 text-muted" />
              </button>
            ))}
            {others.length > 30 && <span className="text-muted">+{others.length - 30}</span>}
          </div>
        )}
        <div className="text-muted">
          {t('Coming from another reader?')}{' '}
          <button type="button" className="link" onClick={() => void opml.load()}>
            {t('Import your feeds')}
          </button>
          <p className="text-sm">
            {t('Export them there first. You get a file that ends in .opml or .xml.')}
          </p>
        </div>
        {(platform().kind === 'desktop' || platform().kind === 'phone') && (
          <p className="text-muted">
            {t('Already using Flugpost elsewhere?')}{' '}
            <button type="button" className="link" onClick={onSync}>
              {t('Connect this device')}
            </button>
          </p>
        )}
      </div>
    </Step>
  )
}
