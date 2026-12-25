import { useParts } from '@flugpost/app/article'
import { langOf } from '@flugpost/app/content'
import { patchArticles, useClient, useData } from '@flugpost/app/data'
import { longTime, plural, t } from '@flugpost/app/language'
import { type Block, editsBetween, knownVersion, textIn, textOf } from '@flugpost/app/versions'
import type { Article, Output, Version } from '@flugpost/core'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { Loading, Problem, Segments, Select } from '../ui/index.tsx'
import { Comparison } from './Comparison.tsx'
import { Content, Words } from './Content.tsx'

type View = 'now' | 'older' | 'changes'

/** What a website has changed in an article since it was first fetched, and every version of it. */
export function Versions({
  article,
  children: current,
}: {
  article: Article
  /** The text as it is now. */
  children: ReactNode
}) {
  const { data, error, refetch, isFetching } = useData('articles.versions', { id: article.id })
  const [view, setView] = useState<View>('changes')
  // The time of a version, because its place in the list changes when another one arrives.
  const [chosen, setChosen] = useState<number>()
  useNewest(article, data)
  if (error) return <Problem error={error} retry={() => void refetch()} />
  if (!data) return <Loading />
  const { versions, isBehind } = data
  const { index, isRead } = knownVersion(data)
  const known = versions[index]
  const [now, before] = [versions[0], versions.find(({ at }) => at === chosen) ?? known]
  if (!now || !before) return current
  // The one that is on the screen stays there when the website edits the article once more. What the page still has from
  // the last look does not decide it.
  if (chosen === undefined && !isFetching) setChosen(before.at)
  const nameOf = (version: Version) =>
    version === known && isRead
      ? t('{time}, the one you read', { time: longTime(version.at) })
      : longTime(version.at)
  const about = {
    now: isBehind && t('Fetched {time} on another device', { time: longTime(now.at) }),
    older: t('Fetched {time}', { time: nameOf(before) }),
    changes: t('Edited between {before} and {now}. Older words are struck through or small.', {
      before: longTime(before.at),
      now: longTime(now.at),
    }),
  }[view]
  return (
    <div className="edits">
      <div className="mb-6 grid justify-items-start gap-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Segments
            label={t('Version')}
            value={view}
            options={[
              ['now', t('Current')],
              ['older', t('Older')],
              ['changes', t('Changes')],
            ]}
            onChange={setView}
          />
          {versions.length > 2 && view !== 'now' && (
            <Select
              aria-label={t('Older version')}
              value={before.at}
              onChange={({ target }) => setChosen(Number(target.value))}
            >
              {versions.slice(1).map((version) => (
                <option key={version.at} value={version.at}>
                  {nameOf(version)}
                </option>
              ))}
            </Select>
          )}
        </div>
        {about && <p className="text-muted text-sm">{about}</p>}
      </div>
      {view === 'now' && (isBehind ? <Whole article={article} version={now} /> : current)}
      {view === 'older' && <Whole article={article} version={before} />}
      {view === 'changes' && <Changes article={article} before={before} after={now} />}
    </div>
  )
}

/** Here, someone also reads a text that only another device has. */
function useNewest({ id }: Article, data?: Output<'articles.versions'>) {
  const client = useClient()
  const textAt = data?.isBehind ? data.versions[0]?.at : undefined
  useEffect(() => {
    if (textAt === undefined) return
    patchArticles([id], { editedSinceRead: false })
    void client.call('articles.track', { id, textAt }).catch(() => {})
  }, [id, textAt, client])
}

/** One version, with its title where that was another one. */
function Whole({ article, version }: { article: Article; version: Version }) {
  const { url, imageUrl } = article
  const nodes = useMemo(() => textOf(version, { url, imageUrl }), [version, url, imageUrl])
  const { pairs } = useParts(article)
  return (
    <div className="grid grid-cols-1 gap-5">
      {version.title !== article.title && (
        <p className="font-semibold text-lg leading-snug" lang={langOf(article)} dir="auto">
          {version.title}
        </p>
      )}
      <Content nodes={nodes} lang={langOf(article)} pairs={pairs} />
    </div>
  )
}

function Changes({
  article,
  before,
  after,
}: {
  article: Article
  before: Version
  after: Version
}) {
  const { url } = article
  const { title, blocks, isFeed } = useMemo(
    () => editsBetween(before, after, url),
    [before, after, url],
  )
  const lang = langOf(article)
  const sides = {
    before: { name: t('Before'), only: t('Only in the older version'), lang },
    after: { only: t('Only in the newer version'), lang },
  }
  if (!title && !isFeed && blocks.every(({ isSame }) => isSame))
    return (
      <p>
        {before.content === after.content && before.whole === after.whole
          ? t('The website took its edits back. The text is the same again.')
          : t('Both versions have the same words.')}
      </p>
    )
  return (
    <div className="grid grid-cols-1 gap-7">
      {title && (
        <section>
          <h2 className="mb-1.5 font-semibold text-muted text-sm">{t('Title')}</h2>
          <Comparison parts={[title]} sides={sides} />
        </section>
      )}
      {blocks.map((block, index) => (
        // Both texts are finished, so the position is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <div key={index}>
          {block.isSame ? (
            <Unchanged block={block} lang={lang} />
          ) : (
            <Comparison parts={block.parts} sides={sides} />
          )}
        </div>
      ))}
      {isFeed && (
        <p className="text-muted text-sm">
          {isFeed === 'same'
            ? t('This is only the text from the feed. The rest of the article is the same.')
            : t(
                'This is only the text from the feed. The whole article is known for one of the two.',
              )}
        </p>
      )}
    </div>
  )
}

/** Whoever looks for changes does not have to read the rest again. */
const Unchanged = ({ block, lang }: { block: Block; lang?: string }) => (
  <details className="group">
    <summary className="flex min-h-8 cursor-pointer items-center gap-1.5 text-muted text-sm">
      {plural(
        block.parts.length,
        '{n} paragraph without changes',
        '{n} paragraphs without changes',
      )}
      <ChevronDown className="size-3.5 flex-none transition-transform group-open:rotate-180" />
    </summary>
    <div className="mt-3 grid grid-cols-1 gap-5">
      <Words nodes={textIn(block)} lang={lang} />
    </div>
  </details>
)
