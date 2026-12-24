import { useData } from '@flugpost/app/data'
import {
  type FeedTopic,
  foundAbout,
  foundTitle,
  type Language,
  languageFrom,
  languageNames,
  type Source,
  useAddFeed,
  useFollow,
  useSource,
  useSources,
} from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { languages, topics } from '@flugpost/core'
import { Check, Languages, Plus } from 'lucide'
import { useEffect, useState } from 'react'
import { surroundings } from '../phone.ts'
import { goBack, navigate } from '../router.ts'
import { Page } from '../ui/form.tsx'
import { Button, cx, Field, Icon, IconButton, Loading, Tap } from '../ui/index.tsx'
import { closeSheet, openSheet } from '../ui/sheet.tsx'

const openFeed = (id: string) => navigate({ view: 'feed', id })
/** An address, or a short form such as r/linux and @name@server. */
const isAddress = (text: string) =>
  /^(https?:\/\/)?[^\s/.]+\.[^\s]{2,}$|^[ru]\/\w+$/i.test(text.trim())

/** One field for both ways: the address of a website, or words to find well-known feeds. */
export function Discover({ address }: { address?: string }) {
  const feed = useAddFeed(openFeed)
  const [topic, setTopic] = useState<FeedTopic>()
  const [language, setLanguage] = useState<Language | 'every'>(() =>
    languageFrom([surroundings().language]),
  )
  const isWebsite = isAddress(feed.text)
  const query = isWebsite ? '' : feed.text.trim()
  const { data } = useData(
    'discover.browse',
    { topic, language: language === 'every' ? undefined : language, query: query || undefined },
    { keep: true },
  )
  const { busy, follow } = useFollow(openFeed)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a website that was shared with the app
  useEffect(() => {
    if (!address) return
    feed.setText(address)
    void feed.find(address)
  }, [address])

  const chooseLanguage = () =>
    openSheet({
      title: t('Language'),
      items: (['every', ...languages] as const).map((code) => ({
        label: code === 'every' ? t('Every language') : languageNames[code],
        checked: code === language,
        run() {
          closeSheet()
          setLanguage(code)
        },
      })),
    })

  return (
    <Page
      title={t('Discover feeds')}
      actions={
        <IconButton icon={Languages} color="onScene" label={t('Language')} onTap={chooseLanguage} />
      }
    >
      <view className="flex flex-col gap-3 px-5 pt-5">
        <Field
          value={feed.text}
          onChange={feed.setText}
          onDone={() => isWebsite && void feed.find()}
          done={isWebsite ? 'go' : 'search'}
          placeholder={t('Website, or a word to search for')}
          problem={feed.problem}
        />
        {isWebsite ? (
          <Button look="solid" icon={Plus} busy={feed.busy} onTap={() => void feed.find()}>
            {t('Add this website')}
          </Button>
        ) : null}
        <Found finder={feed} />
      </view>
      {isWebsite ? null : (
        <>
          {topic ? null : <Services query={query} />}
          <scroll-view
            scroll-orientation="horizontal"
            className="mt-4 w-full"
            style={{ height: '40px' }}
          >
            <view className="flex flex-row gap-2 px-5">
              <Chip label={t('All')} on={!topic} onTap={() => setTopic(undefined)} />
              {topics.map((name) => (
                <Chip
                  key={name}
                  label={t(name)}
                  on={topic === name}
                  onTap={() => setTopic(topic === name ? undefined : name)}
                />
              ))}
            </view>
          </scroll-view>
          <view className="flex flex-col px-5 pt-3">
            {!data ? <Loading /> : null}
            {data?.length === 0 ? (
              <text className="py-6 text-base text-muted leading-normal">
                {t('No feed matches. You can also type the address of any website.')}
              </text>
            ) : null}
            {data?.map((entry) => (
              <FeedOffer
                key={entry.url}
                title={entry.title}
                about={entry.about}
                added={entry.subscribed}
                busy={busy === entry.url}
                onAdd={() => void follow(entry)}
              />
            ))}
          </view>
        </>
      )}
    </Page>
  )
}

export const Chip = ({
  label,
  on,
  mark,
  onTap,
}: {
  label: string
  on: boolean
  /** Several can be chosen, so each chosen one has a mark. */
  mark?: boolean
  onTap: () => void
}) => (
  <Tap
    onTap={onTap}
    chosen={on}
    className={cx(
      'flex h-10 flex-row items-center gap-1.5 rounded-ui border px-3.5',
      on ? 'border-accent bg-accent-soft' : 'border-edge',
    )}
  >
    {mark && on ? <Icon icon={Check} color="accent" size={15} /> : null}
    <text className={cx('text-sm', on ? 'font-strong text-accent' : 'text-ink')}>{label}</text>
  </Tap>
)

const FeedOffer = ({
  title,
  about,
  added,
  busy,
  onAdd,
}: {
  title: string
  about: string
  added?: boolean
  busy?: boolean
  onAdd: () => void
}) => (
  <view className="flex flex-row items-center gap-3 border-line border-b py-3">
    <view className="flex min-w-0 flex-1 flex-col gap-0.5">
      <text className="font-strong text-base text-ink leading-snug">{title}</text>
      <text className="text-muted text-sm leading-snug" text-maxline="3">
        {about}
      </text>
    </view>
    {added ? (
      <view className="flex flex-row items-center gap-1.5 px-2">
        <Icon icon={Check} color="muted" size={16} />
        <text className="text-muted text-sm">{t('Added')}</text>
      </view>
    ) : (
      <Button small busy={busy} onTap={onAdd}>
        {t('Add')}
      </Button>
    )}
  </view>
)

/** Services such as YouTube or Reddit, where a name is enough. */
function Services({ query }: { query: string }) {
  const sources = useSources(query)
  const [all, setAll] = useState(false)
  if (sources.length === 0) return null
  const shown = all || query ? sources : sources.filter(({ isPopular }) => isPopular)
  return (
    <view className="flex flex-col gap-3 px-5 pt-6">
      <text className="font-head text-ink text-xl leading-head">{t('Follow by name')}</text>
      <view className="flex flex-row flex-wrap gap-2">
        {shown.map(({ id, name }) => (
          <Chip
            key={id}
            label={name}
            on={false}
            onTap={() => navigate({ view: 'feeds', id: `source ${id}` })}
          />
        ))}
        {all || query ? null : (
          <Tap className="flex h-10 flex-row items-center px-2" onTap={() => setAll(true)}>
            <text className="text-accent text-sm">{t('Show all {n}', { n: sources.length })}</text>
          </Tap>
        )}
      </view>
    </view>
  )
}

export function FollowSource({ id }: { id: string }) {
  const source = useSources().find((entry) => entry.id === id)
  return (
    <Page title={source?.name ?? ''}>{source ? <SourceForm source={source} /> : <Loading />}</Page>
  )
}

function SourceForm({ source }: { source: Source }) {
  const finder = useSource(source, languageFrom([surroundings().language]), openFeed)
  const find = async () => {
    if (await finder.find()) goBack()
  }
  return (
    <view className="flex flex-col gap-4 px-5 pt-6">
      <text className="text-base text-muted leading-normal">{t(source.about)}</text>
      <Field
        label={t(source.label)}
        placeholder={source.example}
        value={finder.text}
        onChange={finder.setText}
        onDone={() => void find()}
        done="go"
        problem={finder.problem}
      />
      <Button
        look="solid"
        busy={finder.busy}
        disabled={!finder.text.trim()}
        onTap={() => void find()}
      >
        {t('Follow')}
      </Button>
      <Found finder={finder} />
      {source.note ? (
        <text className="text-muted text-sm leading-normal">{t(source.note)}</text>
      ) : null}
    </view>
  )
}

const Found = ({
  finder: { found, adding, add },
}: {
  finder: Pick<ReturnType<typeof useAddFeed>, 'found' | 'adding' | 'add'>
}) =>
  found ? (
    <view className="flex flex-col rounded-ui border border-line px-4 pt-3">
      <text className="pb-1 font-strong text-base text-ink">{foundTitle(found)}</text>
      {found.map((entry) => (
        <FeedOffer
          key={entry.url}
          title={entry.title}
          about={foundAbout(entry)}
          busy={adding === entry.url}
          onAdd={() => void add(entry)}
        />
      ))}
    </view>
  ) : null
