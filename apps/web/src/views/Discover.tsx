import { useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import { languages, topics } from '@flugpost/core'
import { Check, Plus, Search } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { navigate } from '../app/router.ts'
import { play } from '../app/sound.ts'
import { Button, cx, Field, Loading, Segments, Select } from '../ui/index.tsx'

export const languageNames: Record<(typeof languages)[number], string> = {
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
}

const spoken = () => {
  const own = navigator.languages.map((code) => code.slice(0, 2))
  return languages.find((code) => own.includes(code)) ?? 'en'
}

type Language = (typeof languages)[number] | 'every'

export function Discover() {
  const [topic, setTopic] = useState<(typeof topics)[number]>()
  const [language, setLanguage] = useState<Language>(spoken)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string>()
  const words = useDeferredValue(query)
  const run = useRun()
  const { data } = useData(
    'discover.browse',
    { topic, language: language === 'every' ? undefined : language, query: words || undefined },
    { keep: true },
  )

  const add = async (feed: { url: string; title: string }) => {
    setBusy(feed.url)
    const result = await run('feeds.add', { url: feed.url, title: feed.title })
    setBusy(undefined)
    if (!result) return
    play('save')
    toast(t('{name} added', { name: feed.title }), {
      action: { label: t('Open'), run: () => navigate({ view: 'feed', id: result.id }) },
    })
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-48 flex-1">
          <Search
            aria-hidden
            className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
          />
          <input
            className="input !ps-9"
            aria-label={t('Search well-known feeds')}
            placeholder={t('Search well-known feeds')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <Select
          aria-label={t('Language')}
          value={language}
          onChange={(event) => setLanguage(event.target.value as Language)}
        >
          <option value="every">{t('Every language')}</option>
          {languages.map((code) => (
            <option key={code} value={code}>
              {languageNames[code]}
            </option>
          ))}
        </Select>
      </div>
      <Segments<string>
        label={t('Topic')}
        value={topic ?? ''}
        options={[['', t('All')], ...topics.map((name): [string, string] => [name, t(name)])]}
        onChange={(next) => setTopic(topics.find((name) => name === next))}
        className="segments-small"
      />
      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <p className="py-6 text-muted">
          {t('No feed matches. You can add any website under "Your feeds".')}
        </p>
      ) : (
        <div className="grid gap-x-8 md:grid-cols-2">
          {data.map((feed) => (
            <div key={feed.url} className="feed-row">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{feed.title}</div>
                <div className="text-muted text-sm leading-snug">{feed.about}</div>
              </div>
              {feed.subscribed ? (
                <span className="flex items-center gap-1.5 text-muted text-sm">
                  <Check className="size-4" /> {t('Added')}
                </span>
              ) : (
                <Button
                  small
                  busy={busy === feed.url}
                  aria-label={t('Add {name}', { name: feed.title })}
                  onClick={() => void add(feed)}
                >
                  <Plus className={cx('size-4', busy === feed.url && 'hidden')} /> {t('Add')}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <GoogleNews language={language === 'every' ? 'en' : language} />
    </div>
  )
}

/** Google allows its feeds for personal use only, so this is never the default and says so. */
function GoogleNews({ language }: { language: (typeof languages)[number] }) {
  const run = useRun()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="grid gap-3 rounded-ui border border-line p-5"
      onSubmit={async (event) => {
        event.preventDefault()
        setBusy(true)
        const feed = await run('discover.googleNews', { query, language })
        const added = feed && (await run('feeds.add', { url: feed.url, title: feed.title }))
        setBusy(false)
        if (!added) return
        play('save')
        setQuery('')
        toast(t('{name} added', { name: feed.title }), {
          action: { label: t('Open'), run: () => navigate({ view: 'feed', id: added.id }) },
        })
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <Field
          className="min-w-52 flex-1"
          label={t('Follow a search on Google News')}
          placeholder={t('A company, a place, a topic')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button type="submit" busy={busy} disabled={!query.trim()}>
          {t('Follow')}
        </Button>
      </div>
      <p className="hint">
        {t(
          'Google allows this for personal use only. Google sees which searches this server or device asks for.',
        )}
      </p>
    </form>
  )
}
