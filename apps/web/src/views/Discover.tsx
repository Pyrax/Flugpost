import { useData } from '@flugpost/app/data'
import {
  type FeedTopic,
  type Language,
  languageFrom,
  languageNames,
  useFollow,
  useGoogleNews,
} from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { languages, topics } from '@flugpost/core'
import { Check, Plus, Search } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { navigate } from '../app/router.ts'
import { Button, cx, Field, Loading, Segments, Select } from '../ui/index.tsx'

type Choice = Language | 'every'

const openFeed = (id: string) => navigate({ view: 'feed', id })

export function Discover() {
  const [topic, setTopic] = useState<FeedTopic>()
  const [language, setLanguage] = useState<Choice>(() => languageFrom(navigator.languages))
  const [query, setQuery] = useState('')
  const words = useDeferredValue(query)
  const { busy, follow } = useFollow(openFeed)
  const { data } = useData(
    'discover.browse',
    { topic, language: language === 'every' ? undefined : language, query: words || undefined },
    { keep: true },
  )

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
          onChange={(event) => setLanguage(event.target.value as Choice)}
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
                  onClick={() => void follow(feed)}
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

function GoogleNews({ language }: { language: Language }) {
  const { query, setQuery, busy, add } = useGoogleNews(language, openFeed)
  return (
    <form
      className="grid gap-3 rounded-ui border border-line p-5"
      onSubmit={(event) => {
        event.preventDefault()
        void add()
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
