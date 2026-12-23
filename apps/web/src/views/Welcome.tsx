import { useData, useRun } from '@flugpost/app/data'
import { plural, t } from '@flugpost/app/language'
import { languages, topics } from '@flugpost/core'
import { ArrowRight, Check } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { navigate } from '../app/router.ts'
import { play } from '../app/sound.ts'
import type { ThemeModule } from '../themes/types.ts'
import { Button, cx, Segments } from '../ui/index.tsx'
import { languageNames } from './Discover.tsx'
import { AddFeed, useOpml } from './Feeds.tsx'
import { ThemePicker } from './settings/Appearance.tsx'

type Topic = (typeof topics)[number]
type Language = (typeof languages)[number]

/** Two questions, both can be skipped: what to read, and how it should look. */
export function Welcome({ theme: { Scene }, onDone }: { theme: ThemeModule; onDone: () => void }) {
  const [step, setStep] = useState<'feeds' | 'look'>('feeds')
  const run = useRun()
  return (
    <div className="app" data-view="welcome" data-kind="welcome">
      <Scene view="settings" reading={false} />
      <header className="top">
        <span className="brand">Flugpost</span>
        <button type="button" className="ms-auto font-semibold hover:underline" onClick={onDone}>
          {t('Skip')}
        </button>
      </header>
      <main className="main page !pb-0">
        <div className="page-inner panel page-panel mb-10 !max-w-3xl">
          {step === 'feeds' ? (
            <ChooseFeeds
              onNext={() => {
                void run('feeds.refresh', {})
                setStep('look')
              }}
            />
          ) : (
            <Step
              title={t('Choose a look')}
              about={t(
                'Each theme has its own place, layout and sounds. You can change it at any time.',
              )}
              action={
                <Button
                  look="solid"
                  onClick={() => {
                    play('news')
                    onDone()
                    navigate({ view: 'home' })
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
  action,
}: {
  title: string
  about: string
  children: ReactNode
  action: ReactNode
}) {
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="head text-4xl">{title}</h1>
        <p className="mt-2 text-muted leading-relaxed">{about}</p>
      </div>
      {children}
      <div className="sticky bottom-0 -mx-1 -mb-3 flex justify-end border-line border-t bg-panel px-1 pt-4 pb-3">
        {action}
      </div>
    </div>
  )
}

function ChooseFeeds({ onNext }: { onNext: () => void }) {
  const run = useRun()
  const opml = useOpml()
  const own = navigator.languages.map((code) => code.slice(0, 2))
  const [language, setLanguage] = useState<Language>(
    languages.find((code) => own.includes(code)) ?? 'en',
  )
  const [chosen, setChosen] = useState<Topic[]>([])
  const [left, setLeft] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const { data: all } = useData('discover.browse', { language })
  const { data: mine } = useData('feeds.list')
  const hasFeeds = (mine?.feeds.length ?? 0) > 0

  const suggested = useMemo(
    () =>
      chosen.map((topic) => ({
        topic,
        feeds: (all ?? []).filter((feed) => feed.topic === topic).slice(0, 5),
      })),
    [all, chosen],
  )
  const selected = suggested.flatMap(({ feeds }) => feeds).filter(({ url }) => !left.has(url))
  const offered = topics.filter((topic) => all?.some((feed) => feed.topic === topic))
  // biome-ignore lint/correctness/useExhaustiveDependencies: another language has other feeds
  useEffect(() => {
    setLeft(new Set())
  }, [language])

  const finish = async () => {
    if (selected.length === 0) return onNext()
    setBusy(true)
    const safe = (text: string) =>
      text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
    const outlines = suggested
      .map(
        ({ topic, feeds }) =>
          `<outline text="${safe(t(topic))}">${feeds
            .filter(({ url }) => !left.has(url))
            .map(
              ({ title, url }) =>
                `<outline type="rss" text="${safe(title)}" xmlUrl="${safe(url)}"/>`,
            )
            .join('')}</outline>`,
      )
      .join('')
    const result = await run('feeds.import', {
      opml: `<opml version="2.0"><body>${outlines}</body></opml>`,
    })
    setBusy(false)
    if (result) onNext()
  }

  return (
    <Step
      title={t('What do you want to read?')}
      about={t('Pick a few topics to start with. You can add any website later.')}
      action={
        <Button
          look="solid"
          busy={busy}
          disabled={selected.length === 0 && !hasFeeds}
          onClick={() => void finish()}
        >
          {selected.length > 0
            ? plural(selected.length, 'Add {n} feed', 'Add {n} feeds')
            : t('Continue')}
          <ArrowRight className="size-4" />
        </Button>
      }
    >
      <Segments<Language>
        label={t('Language')}
        value={language}
        options={languages.map((code) => [code, languageNames[code]])}
        onChange={setLanguage}
        className="justify-self-start"
      />
      <div className="flex flex-wrap gap-2">
        {offered.map((topic) => {
          const on = chosen.includes(topic)
          return (
            <button
              key={topic}
              type="button"
              aria-pressed={on}
              className={cx('topic', on && 'topic-on')}
              onClick={() => {
                play('move')
                setChosen(on ? chosen.filter((entry) => entry !== topic) : [...chosen, topic])
              }}
            >
              {on && <Check className="size-4" />} {t(topic)}
            </button>
          )
        })}
      </div>
      {suggested.map(({ topic, feeds }) => (
        <fieldset key={topic}>
          <legend className="head text-xl">{t(topic)}</legend>
          <div className="mt-1.5 grid gap-x-8 sm:grid-cols-2">
            {feeds.map((feed) => (
              <label key={feed.url} className="flex items-start gap-3 py-2">
                <input
                  type="checkbox"
                  className="mt-1 size-4 flex-none accent-accent"
                  checked={!left.has(feed.url)}
                  onChange={() => {
                    const next = new Set(left)
                    if (!next.delete(feed.url)) next.add(feed.url)
                    setLeft(next)
                  }}
                />
                <span className="min-w-0">
                  <span className="block font-medium">{feed.title}</span>
                  <span className="block text-muted text-sm leading-snug">{feed.about}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="grid gap-3 border-line border-t pt-5">
        <h2 className="head text-xl">{t('Or add a website you already know')}</h2>
        <AddFeed />
        {hasFeeds && (
          <p className="flex items-center gap-2 text-muted">
            <Check className="size-4 text-accent" />
            {plural(mine?.feeds.length ?? 0, '{n} feed so far', '{n} feeds so far')}
          </p>
        )}
        <p className="text-muted">
          {t('Coming from another reader?')}{' '}
          <button type="button" className="link" onClick={() => void opml.load()}>
            {t('Import your feeds')}
          </button>
        </p>
      </div>
    </Step>
  )
}
