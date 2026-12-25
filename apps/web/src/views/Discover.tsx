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
import { isMailAddress } from '@flugpost/app/mail'
import { languages, topics } from '@flugpost/core'
import { Check, Plus } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Button, cx, SearchField, Segments, Select } from '../ui/index.tsx'
import { Waiting } from '../ui/Waiting.tsx'
import { Amount, Found, NewsAbout, openFeed, Sources } from './Sources.tsx'

type Choice = Language | 'every'

export function Discover() {
  const [topic, setTopic] = useState<FeedTopic>()
  const [language, setLanguage] = useState<Choice>(() => languageFrom(navigator.languages))
  const finder = useAddFeed(openFeed)
  const query = finder.text
  const isSearch = query.trim() !== ''
  const words = useDeferredValue(query)
  const isWebsite = isAddress(query)
  const isMail = isMailAddress(query)
  const { busy, follow } = useFollow(openFeed)
  const services = useSources(words)
  const own = language === 'every' ? undefined : language
  const { data } = useData(
    'discover.browse',
    { topic, language: own, query: words || undefined },
    { keep: true },
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {/* On a narrow phone, the language fills a line of its own. */}
      <div className="flex flex-wrap gap-2 [&>.select]:grow">
        <SearchField
          className="min-w-[min(12rem,100%)] !grow-999"
          label={t('Outlet, service or address')}
          placeholder={t('Name or address')}
          value={query}
          onChange={(event) => {
            finder.setText(event.target.value)
            // A search looks through every topic and language.
            setTopic(undefined)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && isWebsite && !event.nativeEvent.isComposing)
              void finder.find()
          }}
        />
        <Select
          aria-label={t('Language')}
          value={isSearch ? 'every' : language}
          // Nothing could be chosen there while a search looks through all of them.
          disabled={isSearch}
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
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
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
      {!topic && <Sources query={words} language={own ?? 'en'} />}
      {!isSearch && (
        <Segments<string>
          label={t('Topic')}
          value={topic ?? ''}
          options={[['', t('All')], ...topics.map((name): [string, string] => [name, t(name)])]}
          onChange={(next) => setTopic(topics.find((name) => name === next))}
          className="segments-small segments-line"
        />
      )}
      {!data && <Waiting for={['discover.browse']} />}
      {data?.length === 0 && !isWebsite && !isMail && !(words && services.length > 0) && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 py-6">
          <p className="text-muted">
            {t('No feed matches. You can also type the address of any website.')}
          </p>
          <NewsAbout finder={finder} language={own ?? 'en'} open={openFeed} />
        </div>
      )}
      {data && data.length > 0 && (
        <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2 md:[&>.feed-row:nth-child(2)]:border-t-0">
          {data.map((feed) => (
            <div key={feed.url} className="feed-row">
              <div className="wrap-anywhere min-w-0 flex-1">
                <div className="font-medium">{feed.title}</div>
                <div className="text-muted text-sm leading-snug">
                  {feed.about}
                  <Amount feed={feed} />
                </div>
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
