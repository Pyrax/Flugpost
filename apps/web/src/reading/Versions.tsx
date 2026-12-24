import { langOf } from '@flugpost/app/content'
import { useData } from '@flugpost/app/data'
import { longTime, plural, t } from '@flugpost/app/language'
import { type Block, editsBetween, knownVersion, textIn, textOf } from '@flugpost/app/versions'
import type { Article, Version } from '@flugpost/core'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Loading, Problem, Segments, Select } from '../ui/index.tsx'
import { Comparison } from './Comparison.tsx'
import { Content, Words } from './Content.tsx'

type View = 'now' | 'then' | 'changes'

/** What a website has changed in an article since it was first fetched, and every version of it. */
export function Versions({
  article,
  children: current,
}: {
  article: Article
  /** The text as it is now. */
  children: ReactNode
}) {
  const { data, error, refetch } = useData('articles.versions', { id: article.id })
  const [view, setView] = useState<View>('changes')
  const [chosen, setChosen] = useState<number>()
  if (error) return <Problem error={error} retry={() => void refetch()} />
  if (!data) return <Loading />
  const known = knownVersion(data)
  const index = chosen ?? known
  const [now, before] = [data.versions[0], data.versions[index]]
  if (!now || !before) return current
  const isRead = (data.openedAt ?? 0) >= (data.versions[known]?.at ?? Infinity)
  const nameOf = ({ at }: Version, position: number) =>
    position === known && isRead
      ? t('{time}, the one you read', { time: longTime(at) })
      : longTime(at)
  return (
    <div className="versions">
      <div className="mb-6 grid justify-items-start gap-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Segments
            label={t('Version')}
            value={view}
            options={[
              ['now', t('Current')],
              ['then', t('Older')],
              ['changes', t('Changes')],
            ]}
            onChange={setView}
          />
          {data.versions.length > 2 && view !== 'now' && (
            <Select
              aria-label={t('Older version')}
              value={index}
              onChange={({ target }) => setChosen(Number(target.value))}
            >
              {data.versions.slice(1).map((version, position) => (
                <option key={version.at} value={position + 1}>
                  {nameOf(version, position + 1)}
                </option>
              ))}
            </Select>
          )}
        </div>
        {view !== 'now' && (
          <p className="text-muted text-sm">
            {view === 'changes'
              ? t('Edited between {before} and {now}', {
                  before: longTime(before.at),
                  now: longTime(now.at),
                })
              : t('Fetched {time}', { time: nameOf(before, index) })}
          </p>
        )}
      </div>
      {view === 'now' && current}
      {view === 'then' && <Older article={article} version={before} />}
      {view === 'changes' && <Changes article={article} before={before} after={now} />}
    </div>
  )
}

function Older({ article, version }: { article: Article; version: Version }) {
  const nodes = useMemo(() => textOf(version, article), [version, article])
  return (
    <div className="grid grid-cols-1 gap-5">
      {version.title !== article.title && (
        <p className="font-semibold text-lg leading-snug" lang={langOf(article)} dir="auto">
          {version.title}
        </p>
      )}
      <Content nodes={nodes} lang={langOf(article)} />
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
  const { title, blocks, isBeginning } = useMemo(
    () => editsBetween(before, after, article),
    [before, after, article],
  )
  const lang = langOf(article)
  const sides = {
    before: { only: t('Only in the older version'), lang },
    after: { only: t('Only in the newer version'), lang },
  }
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
      {isBeginning && (
        <p className="text-muted text-sm">
          {t('This is only the text from the feed. The whole article is known for one of the two.')}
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
