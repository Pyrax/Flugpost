import { useData } from '@flugpost/app/data'
import {
  type FeedTopic,
  isAddress,
  type Language,
  languageFrom,
  languageNames,
  useAddFeed,
  useFollow,
  useSources,
} from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { languages, topics } from '@flugpost/core'
import { Check, Plus, Search } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { navigate } from '../app/router.ts'
import { Button, cx, Loading, Segments, Select } from '../ui/index.tsx'
import { Found, Sources } from './Sources.tsx'

type Choice = Language | 'every'

const openFeed = (id: string) => navigate({ view: 'feed', id })

export function Discover() {
  const [topic, setTopic] = useState<FeedTopic>()
  const [language, setLanguage] = useState<Choice>(() => languageFrom(navigator.languages))
  const finder = useAddFeed(openFeed)
  const query = finder.text
  const words = useDeferredValue(query)
  const isWebsite = isAddress(query)
  const { busy, follow } = useFollow(openFeed)
  const services = useSources(words)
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
            aria-label={t('Outlet, service or address')}
            placeholder={t('Outlet, service or address')}
            value={query}
            onChange={(event) => finder.setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && isWebsite) void finder.find()
            }}
          />
        </label>
        <Select
          aria-label={t('Language')}
          // A search looks through every language.
          value={query.trim() ? 'every' : language}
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
      {isWebsite && (
        <div className="grid gap-3">
          <Button
            look="solid"
            className="justify-self-start"
            busy={finder.busy}
            onClick={() => void finder.find()}
          >
            {!finder.busy && <Plus className="size-4" />}
            <span className="truncate">{t('Follow {name}', { name: query.trim() })}</span>
          </Button>
          <Found finder={finder} />
        </div>
      )}
      {!topic && <Sources query={words} language={language === 'every' ? 'en' : language} />}
      {!isWebsite && (
        <Segments<string>
          label={t('Topic')}
          value={topic ?? ''}
          options={[['', t('All')], ...topics.map((name): [string, string] => [name, t(name)])]}
          onChange={(next) => setTopic(topics.find((name) => name === next))}
          className="segments-small"
        />
      )}
      {!data ? (
        <Loading />
      ) : data.length === 0 &&
        (isWebsite || (words && services.length > 0)) ? null : data.length === 0 ? (
        <p className="py-6 text-muted">
          {t('No feed matches. You can also type the address of any website.')}
        </p>
      ) : (
        <div className="grid gap-x-8 md:grid-cols-2 md:[&>.feed-row:nth-child(2)]:border-t-0">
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
    </div>
  )
}
