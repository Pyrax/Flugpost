import {
  type AiChange,
  type Article,
  type Change,
  countWords,
  diffWords,
  parseContent,
  toText,
} from '@flugpost/core'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useRun } from '../app/data.ts'
import { longTime, number, t } from '../app/language.ts'
import { Button, cx, Segments } from '../ui/index.tsx'
import { AiText, Content } from './Content.tsx'

/** Shows what was added and removed. Two texts without common ground are shown one after the other instead. */
export function Diff({ before, after }: { before: string; after: string }) {
  const changes = useMemo(() => diffWords(before, after), [before, after])
  const kept = changes.reduce((sum, { type, text }) => (type === 'same' ? sum + text.trim().length : sum), 0)
  if (kept < after.length * 0.3)
    return (
      <span className="grid gap-1.5">
        <del>{before}</del>
        <ins className="justify-self-start">{after}</ins>
      </span>
    )
  return <>{changes.map(renderChange)}</>
}

const renderChange = ({ type, text }: Change, index: number): ReactNode => {
  // biome-ignore lint/suspicious/noArrayIndexKey: the parts belong to one finished comparison
  if (type === 'added') return <ins key={index}>{text}</ins>
  // biome-ignore lint/suspicious/noArrayIndexKey: the parts belong to one finished comparison
  if (type === 'removed') return <del key={index}>{text}</del>
  return text
}

/** 420 to 130 words, 69% shorter. */
export function lengthChange(before: string, after: string): string {
  const [a, b] = [countWords(before), countWords(after)]
  const words = t('{a} to {b} words', { a: number(a), b: number(b) })
  if (a === 0 || a === b) return words
  const percent = Math.round((Math.abs(b - a) / a) * 100)
  return `${words}, ${t(b < a ? '{n}% shorter' : '{n}% longer', { n: number(percent) })}`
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
  const what = title && excerpt ? t('AI title and summary') : title ? t('AI title') : t('AI summary')
  return (
    <div className="change">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="font-semibold text-ai">{hidden ? t('Original title') : what}</span>
        {!hidden && title && (
          <span className="min-w-0 text-muted">
            {t('Original:')} <q className="text-ink">{originalTitle}</q>
          </span>
        )}
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? 'Hide comparison' : 'Compare')}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => void run('articles.showOriginal', { id: article.id, original: !hidden })}
        >
          {t(hidden ? 'Use the AI title' : 'Use the original')}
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

/** The text of an article, and when AI has rewritten it, both versions and the difference between them. */
export function ArticleText({ article, skipImage }: { article: Article; skipImage?: string | null }) {
  const [version, setVersion] = useState<Version>('ai')
  const { change } = article
  const original = useMemo(
    () => (change?.content ? toText(parseContent(article.content, article.url)) : ''),
    [change?.content, article.content, article.url],
  )
  const content = <Content html={article.content} baseUrl={article.url} skipImage={skipImage} />
  if (!change?.content) return content
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segments
          label={t('Version')}
          value={version}
          options={[
            ['ai', t('AI version')],
            ['original', t('Original')],
            ['compare', t('Compare')],
          ]}
          onChange={setVersion}
        />
        <span className="text-ai text-sm">
          {change.contentModel}, {lengthChange(original, change.content)}
        </span>
      </div>
      {version === 'original' && content}
      {version === 'ai' && <AiText text={change.content} />}
      {version === 'compare' && (
        <div className="grid gap-5">
          <Comparison before={original} after={change.content} />
          {change.contentPrompt && <Prompt text={change.contentPrompt} />}
        </div>
      )}
    </>
  )
}

function Comparison({ before, after }: { before: string; after: string }) {
  const changes = useMemo(() => diffWords(before, after), [before, after])
  const kept = changes.reduce((sum, { type, text }) => (type === 'same' ? sum + text.trim().length : sum), 0)
  // A translation shares almost no words with its original, so both stand side by side.
  if (kept < after.length * 0.35)
    return (
      <div className="grid gap-6 @2xl:grid-cols-2">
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
  return <div className={cx('prose whitespace-pre-line')}>{changes.map(renderChange)}</div>
}

export function RewriteHint({ onOpen }: { onOpen: () => void }) {
  return (
    <Button small onClick={onOpen}>
      {t('Connect an AI')}
    </Button>
  )
}
