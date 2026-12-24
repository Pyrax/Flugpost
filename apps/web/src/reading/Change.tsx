import { compare, lengthChange } from '@flugpost/app/changes'
import { guessLanguage } from '@flugpost/app/content'
import { useRun } from '@flugpost/app/data'
import { longTime, t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { type AiChange, type Article, type Change, parseContent, toText } from '@flugpost/core'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Segments } from '../ui/index.tsx'
import { AiText } from './Content.tsx'

/** Shows what was added and removed. Two texts without common ground are shown one after the other instead. */
function Diff({ before, after }: { before: string; after: string }) {
  const { changes, kept } = useMemo(() => compare(before, after), [before, after])
  if (kept < 0.3)
    return (
      <span className="grid gap-1.5">
        <del>{before}</del>
        <ins className="justify-self-start">{after}</ins>
      </span>
    )
  return <>{changes.map(renderChange)}</>
}

const renderChange = ({ type, text }: Change, index: number): ReactNode => {
  if (type === 'added') return <ins key={index}>{text}</ins>
  if (type === 'removed') return <del key={index}>{text}</del>
  return text
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid gap-0.5">
    <dt className="font-semibold text-muted text-xs">{name}</dt>
    <dd>{children}</dd>
  </div>
)

const Prompt = ({ text }: { text: string }) => (
  <details className="group">
    <summary className="flex cursor-pointer items-center gap-1 font-semibold text-muted text-xs">
      {t('Instructions the AI got')}
      <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
    </summary>
    <p className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-ui bg-bg p-3 text-xs leading-relaxed">
      {text}
    </p>
  </details>
)

/** The line below a title that AI has changed, with everything needed to judge the change. */
export function TitleChange({ article, change }: { article: Article; change: AiChange }) {
  const run = useRun()
  const [open, setOpen] = useState(false)
  const { title, excerpt, originalTitle, originalExcerpt, hidden } = change
  if (title === null && excerpt === null) return null
  const what =
    title && excerpt ? t('AI title and summary') : title ? t('AI title') : t('AI summary')
  return (
    <div className="change">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="font-semibold text-ai">{hidden ? t('Original title') : what}</span>
        {!hidden && title && (
          <span className="outside min-w-0 text-muted">
            {t('Original:')}{' '}
            <q className="text-ink" lang={guessLanguage(originalTitle)}>
              {originalTitle}
            </q>
          </span>
        )}
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? 'Hide the changes' : 'Show the changes')}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => void run('articles.showOriginal', { id: article.id, original: !hidden })}
        >
          {t(
            hidden
              ? title
                ? 'Use the AI title'
                : 'Use the AI summary'
              : title
                ? 'Use the original title'
                : 'Use the original',
          )}
        </button>
      </div>
      {open && (
        <dl className="mt-3 grid gap-3.5 rounded-ui border border-line bg-raised p-4 text-[0.9375rem] leading-relaxed">
          {title && (
            <Fact name={`${t('Title')}: ${lengthChange(originalTitle, title)}`}>
              <Diff before={originalTitle} after={title} />
            </Fact>
          )}
          {excerpt && (
            <Fact name={`${t('Summary')}: ${lengthChange(originalExcerpt, excerpt)}`}>
              <Diff before={originalExcerpt} after={excerpt} />
            </Fact>
          )}
          {change.reason && <Fact name={t('Reason')}>{change.reason}</Fact>}
          <Fact name={t('Written by')}>
            {change.model}, {longTime(change.createdAt)}
          </Fact>
          <Prompt text={change.prompt} />
        </dl>
      )}
    </div>
  )
}

type Version = 'ai' | 'original' | 'compare'

/** The rewritten articles whose original someone liked better, on this device. */
const originals = store<string[]>([], 'originals')
export const preferOriginal = (id: string, isPreferred: boolean) =>
  originals.set((ids) => [
    ...ids.filter((entry) => entry !== id).slice(-300),
    ...(isPreferred ? [id] : []),
  ])
export const useIsOriginal = (id: string) => originals.use().includes(id)

/** The text of an article, and when AI has rewritten it, both versions and the difference between them. */
export function ArticleText({
  article,
  coming,
  children: content,
}: {
  article: Article
  /** A version that is still being written: what is there of it, and what to say below it. */
  coming?: { text: string; note: ReactNode }
  /** The original. */
  children: ReactNode
}) {
  const [isComparing, setComparing] = useState(false)
  // Its paragraphs come one by one. When the last one is there, the others are not shown anew.
  const [wasComing] = useState(Boolean(coming))
  const isOriginal = useIsOriginal(article.id)
  const version: Version = isComparing ? 'compare' : isOriginal ? 'original' : 'ai'
  const { change } = article
  const original = useMemo(
    () => (change?.content ? toText(parseContent(article.content, article.url)) : ''),
    [change?.content, article.content, article.url],
  )
  const text = change?.content ?? coming?.text
  if (text === undefined) return content
  const facts = change?.content
    ? `${change.contentModel}, ${lengthChange(original, change.content)}`
    : undefined
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segments
          label={t('Version')}
          value={version}
          options={[
            ['ai', t('AI version')],
            ['original', t('Original')],
            ['compare', t('Compare'), !change?.content],
          ]}
          onChange={(next) => {
            setComparing(next === 'compare')
            if (next !== 'compare') preferOriginal(article.id, next === 'original')
          }}
        />
        {/* As high as one line from the start, because someone may be reading below it when the facts come. */}
        <span className="min-w-0 flex-[1_1_12rem] truncate text-ai text-sm" title={facts}>
          {facts ?? '\u00a0'}
        </span>
      </div>
      {version === 'original' && content}
      {version === 'ai' && (
        <div className={wasComing ? 'coming' : 'appear'}>
          <AiText text={text} />
          {!change?.content && coming?.note}
        </div>
      )}
      {version === 'compare' && change?.content && (
        <div className="grid grid-cols-1 gap-5">
          <Comparison before={original} after={text} />
          {change.contentPrompt && <Prompt text={change.contentPrompt} />}
        </div>
      )}
    </>
  )
}

function Comparison({ before, after }: { before: string; after: string }) {
  const { changes, kept } = useMemo(() => compare(before, after), [before, after])
  // A translation shares almost no words with its original, so both stand side by side.
  if (kept < 0.35)
    return (
      <div className="grid grid-cols-1 gap-6 @2xl:grid-cols-2">
        <section>
          <h3 className="mb-2 font-semibold text-muted text-sm">{t('Original')}</h3>
          <div className="prose prose-small whitespace-pre-line">{before}</div>
        </section>
        <section>
          <h3 className="mb-2 font-semibold text-ai text-sm">{t('AI version')}</h3>
          <AiText text={after} small />
        </section>
      </div>
    )
  return <div className="prose whitespace-pre-line">{changes.map(renderChange)}</div>
}
