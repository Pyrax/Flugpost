import { compare, lengthChange } from '@flugpost/app/changes'
import { useRun } from '@flugpost/app/data'
import { longTime, t } from '@flugpost/app/language'
import { type AiChange, type Article, type Change, parseContent, toText } from '@flugpost/core'
import { ChevronDown, ChevronUp } from 'lucide'
import { type ReactNode, useMemo, useState } from 'react'
import { Icon, Segments, Tap } from '../ui/index.tsx'
import { AiText, Content } from './Content.tsx'

const Marked = ({ changes }: { changes: Change[] }): ReactNode =>
  changes.map(({ type, text }, index) =>
    type === 'same' ? (
      text
    ) : (
      <text
        // biome-ignore lint/suspicious/noArrayIndexKey: a comparison never changes its order
        key={index}
        className={type === 'added' ? 'bg-ai-soft text-ai' : 'text-muted line-through'}
      >
        {text}
      </text>
    ),
  )

/** Shows what was added and removed. Two texts without common ground are shown one after the other instead. */
function Diff({ before, after }: { before: string; after: string }) {
  const { changes, kept } = useMemo(() => compare(before, after), [before, after])
  if (kept < 0.3)
    return (
      <view className="flex flex-col gap-1.5">
        <text className="text-base text-muted leading-snug line-through">{before}</text>
        <text className="text-ai text-base leading-snug">{after}</text>
      </view>
    )
  return (
    <text className="text-base text-ink leading-snug">
      <Marked changes={changes} />
    </text>
  )
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <view className="flex flex-col gap-1">
    <text className="font-strong text-muted text-xs">{name}</text>
    {children}
  </view>
)

function Prompt({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <view className="flex flex-col gap-1.5">
      <Tap onTap={() => setOpen(!open)} className="flex flex-row items-center gap-1 py-3">
        <text className="font-strong text-muted text-xs">{t('Instructions the AI got')}</text>
        <Icon icon={open ? ChevronUp : ChevronDown} color="muted" size={15} />
      </Tap>
      {open ? (
        <text className="rounded-ui bg-soft p-3 text-ink text-xs leading-snug">{text}</text>
      ) : null}
    </view>
  )
}

const Link = ({ children, onTap }: { children: string; onTap: () => void }) => (
  <Tap onTap={onTap} className="py-3 pr-4">
    <text className="font-strong text-accent text-sm">{children}</text>
  </Tap>
)

/** The lines below a title that AI has changed, with everything needed to judge the change. */
export function TitleChange({ article, change }: { article: Article; change: AiChange }) {
  const run = useRun()
  const [open, setOpen] = useState(false)
  const { title, excerpt, originalTitle, originalExcerpt, hidden } = change
  if (title === null && excerpt === null) return null
  const what =
    title && excerpt ? t('AI title and summary') : title ? t('AI title') : t('AI summary')
  return (
    <view className="mt-4 flex flex-col border-ai border-l-2 pl-3.5">
      <text className="font-strong text-ai text-sm leading-snug">
        {hidden ? t('Original title') : what}
      </text>
      {!hidden && title ? (
        <text className="mt-1 text-ink text-sm leading-snug">
          <text className="text-muted">{`${t('Original:')} `}</text>
          {originalTitle}
        </text>
      ) : null}
      <view className="mt-0.5 flex flex-row flex-wrap">
        <Link onTap={() => setOpen(!open)}>
          {t(open ? 'Hide the changes' : 'Show the changes')}
        </Link>
        <Link
          onTap={() => void run('articles.showOriginal', { id: article.id, original: !hidden })}
        >
          {t(hidden ? 'Use the AI title' : 'Use the original title')}
        </Link>
      </view>
      {open ? (
        <view className="mt-1.5 flex flex-col gap-3.5 rounded-ui border border-line bg-raised p-3.5">
          {title ? (
            <Fact name={`${t('Title')}: ${lengthChange(originalTitle, title)}`}>
              <Diff before={originalTitle} after={title} />
            </Fact>
          ) : null}
          {excerpt ? (
            <Fact name={`${t('Summary')}: ${lengthChange(originalExcerpt, excerpt)}`}>
              <Diff before={originalExcerpt} after={excerpt} />
            </Fact>
          ) : null}
          {change.reason ? (
            <Fact name={t('Reason')}>
              <text className="text-ink text-sm leading-snug">{change.reason}</text>
            </Fact>
          ) : null}
          <Fact name={t('Written by')}>
            <text className="text-ink text-sm">
              {`${change.model}, ${longTime(change.createdAt)}`}
            </text>
          </Fact>
          <Prompt text={change.prompt} />
        </view>
      ) : null}
    </view>
  )
}

type Version = 'ai' | 'original' | 'compare'

/** The text of an article, and when AI has rewritten it, both versions and the difference between them. */
export function ArticleText({
  article,
  skipImage,
}: {
  article: Article
  skipImage?: string | null
}) {
  const [version, setVersion] = useState<Version>('ai')
  const { change } = article
  const original = useMemo(
    () => (change?.content ? toText(parseContent(article.content, article.url)) : ''),
    [change?.content, article.content, article.url],
  )
  const content = <Content html={article.content} baseUrl={article.url} skipImage={skipImage} />
  if (!change?.content) return content
  return (
    <view className="flex flex-col gap-5">
      <view className="flex flex-col gap-2">
        <Segments
          value={version}
          options={[
            ['ai', t('AI version')],
            ['original', t('Original')],
            ['compare', t('Changes')],
          ]}
          onChange={setVersion}
        />
        <text className="text-ai text-sm leading-snug">
          {`${change.contentModel}, ${lengthChange(original, change.content)}`}
        </text>
      </view>
      {version === 'original' ? content : null}
      {version === 'ai' ? <AiText text={change.content} /> : null}
      {version === 'compare' ? (
        <view className="flex flex-col gap-5">
          <Comparison before={original} after={change.content} />
          {change.contentPrompt ? <Prompt text={change.contentPrompt} /> : null}
        </view>
      ) : null}
    </view>
  )
}

function Comparison({ before, after }: { before: string; after: string }) {
  const { changes, kept } = useMemo(() => compare(before, after), [before, after])
  // A translation shares almost no words with its original, so both stand below each other.
  if (kept < 0.35)
    return (
      <view className="flex flex-col gap-6">
        <Fact name={t('AI version')}>
          <AiText text={after} small />
        </Fact>
        <Fact name={t('Original')}>
          <text className="text-base text-ink leading-normal">{before}</text>
        </Fact>
      </view>
    )
  return (
    <text className="text-ink text-prose">
      <Marked changes={changes} />
    </text>
  )
}
