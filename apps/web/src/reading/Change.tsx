import { guessLanguage, langOf, lengthChange } from '@flugpost/app/content'
import { queries, useRun } from '@flugpost/app/data'
import { longTime, t } from '@flugpost/app/language'
import { comparing, preferOriginal, showVersion, useIsOriginal } from '@flugpost/app/original'
import { store } from '@flugpost/app/store'
import { type Article, parseContent, toText } from '@flugpost/core'
import { shownText } from '@flugpost/core/content/whole'
import { ChevronDown } from 'lucide-react'
import {
  type ReactNode,
  startTransition,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { LineComparison, TextComparison, Versions } from '../app/parts.tsx'
import { coveredIn } from '../app/scroll.ts'
import { cx, Segments } from '../ui/index.tsx'
import { AiText } from './Content.tsx'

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

/** Changes the title and the summary to those of one version, also in the lists that are open already. */
function useTitles(id: string) {
  const run = useRun()
  return async (original: boolean) => {
    if ((await run('articles.showOriginal', { id, original })) === false) return
    const article = queries.getQueryData<Article>(['articles.get', { id }])
    if (article) showVersion(article, original)
  }
}

type AiChange = NonNullable<Article['change']>

/** What an AI wrote, where the line above it does not say so. */
const ByAi = ({ children }: { children: string }) => (
  <p className="by-ai font-semibold text-ai">{children}</p>
)

/** What the AI changed, why, and what it was told to do. All of it is part of the page, right where the text changed. */
function Changes({
  article,
  change,
  isSummaryNew,
}: {
  article: Article
  change: AiChange
  /** The summary by AI was not on the screen before. */
  isSummaryNew: boolean
}) {
  const { title, excerpt, originalTitle, originalExcerpt, reason, hidden } = change
  const lang = article.lang ?? undefined
  const facts = [
    title && `${t('Title')}: ${lengthChange(originalTitle, title)}`,
    excerpt && `${t('Summary')}: ${lengthChange(originalExcerpt, excerpt)}`,
    reason,
    `${change.model}, ${longTime(change.createdAt)}`,
  ]
  return (
    <div className="changes">
      {/* Otherwise both titles are there already. */}
      {title && hidden && (
        <>
          <ByAi>{t('AI title')}</ByAi>
          <LineComparison before={originalTitle} after={title} lang={lang} />
        </>
      )}
      {excerpt && (
        <>
          {isSummaryNew && <ByAi>{t('AI summary')}</ByAi>}
          <LineComparison before={originalExcerpt} after={excerpt} lang={lang} />
        </>
      )}
      <ul className="about">
        {facts.filter(Boolean).map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      <Prompt text={change.prompt} />
    </div>
  )
}

/** What someone reads now, and the button for the other version. */
const namesOf = ({ title, excerpt }: AiChange) =>
  title
    ? {
        ai: excerpt ? t('AI title and summary') : t('AI title'),
        original: t('Original title'),
        useAi: t('Use the AI title'),
        useOriginal: t('Use the original title'),
      }
    : {
        ai: t('AI summary'),
        original: t('Original summary'),
        useAi: t('Use the AI summary'),
        useOriginal: t('Use the original'),
      }

/** The line below a title that AI has changed, its summary, and everything needed to judge the change. */
export function TitleChange({
  article,
  hasSwitch,
}: {
  article: Article
  /** The switch above the text also changes the title. */
  hasSwitch: boolean
}) {
  const setTitles = useTitles(article.id)
  const [open, setOpen] = useState(false)
  const { change } = article
  // An AI may write the summary while someone reads the text below. Then it waits until they want it.
  const [mayShow, setMayShow] = useState(Boolean(change?.excerpt) && !hasSwitch)
  if (!change || !(change.title || change.excerpt) || (hasSwitch && change.hidden)) return null
  const { title, originalTitle, hidden } = change
  const summary = !hasSwitch && !hidden && mayShow && change.excerpt
  /** Nothing by an AI is on the screen. */
  const isOriginal = hidden || !(hasSwitch || title || summary)
  const names = namesOf(change)
  return (
    <div className="change">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
        <span className={cx('font-semibold', isOriginal ? 'text-muted' : 'text-ai')}>
          {isOriginal ? names.original : names.ai}
        </span>
        {!hidden && title && (
          <span className="outside min-w-0 text-muted">
            {t('Original:')}{' '}
            <q className="text-ink" lang={guessLanguage(originalTitle)}>
              {originalTitle}
            </q>
          </span>
        )}
        <button
          type="button"
          className="link"
          aria-expanded={open}
          // The article stays on the screen while the comparison loads for the first time.
          onClick={() => startTransition(() => setOpen(!open))}
        >
          {t(open ? 'Hide the changes' : 'Show the changes')}
        </button>
        {!hasSwitch && (
          <button
            type="button"
            className="link"
            onClick={() => {
              setMayShow(true)
              void setTitles(!isOriginal)
            }}
          >
            {isOriginal ? names.useAi : names.useOriginal}
          </button>
        )}
      </div>
      {summary && !open && (
        <p className="summary" lang={guessLanguage(summary)} dir="auto">
          {summary}
        </p>
      )}
      {open && <Changes article={article} change={change} isSummaryNew={!summary} />}
    </div>
  )
}

type Version = 'ai' | 'original' | 'compare'

export const useIsComparing = (id: string) => comparing.use() === id

export function useVersion(article: Article): Version {
  const isOriginal = useIsOriginal(article)
  return useIsComparing(article.id) ? 'compare' : isOriginal ? 'original' : 'ai'
}

/** The words of a paragraph in both versions, if the comparison shows them in one: without those that went, and new ones. */
const wordsIn = (element: Element) =>
  ['mark > s', 'mark:not(:has(> s))'].map((others) => {
    const copy = element.cloneNode(true) as Element
    for (const it of copy.querySelectorAll(others)) it.remove()
    return copy.textContent.replace(/\s/g, '')
  })

/** Where the buttons for the versions are, and every paragraph by its words. Some are in more than one version. */
function places() {
  const text = '[data-version] .prose'
  const all = document.querySelectorAll(
    `.versions, ${text} > :not(ul, ol, hr), ${text} > :is(ul, ol) > li`,
  )
  return [...all].flatMap((it) => {
    const { top, bottom, height } = it.getBoundingClientRect()
    const isButtons = it.matches('.versions')
    const words = isButtons ? [' '] : wordsIn(it).filter(Boolean)
    return height && words.length > 0 ? [{ words, isButtons, top, bottom }] : []
  })
}

/** Shows another version. What someone is reading stays where it is, also when the title above gets another height. */
function switchTo(show: () => void) {
  const box = document.querySelector('.reader')
  const body = document.querySelector<HTMLElement>('.reader-body')
  if (!box || !body) return show()
  const start = box.getBoundingClientRect().top + coveredIn(box)
  // The buttons, if they are in sight. Otherwise what is in the upper half of the screen, where people read.
  const before = places().filter(({ isButtons, top, bottom }) =>
    isButtons ? top >= start : bottom > start + box.clientHeight / 3,
  )
  flushSync(show)
  const after = places()
  for (const was of before) {
    const is = after.find(({ words }) => words.some((it) => was.words.includes(it)))
    if (!is) continue
    const target = box.scrollTop + is.top - was.top
    // A shorter text would end above the bottom of the screen, and pull everything down.
    body.style.minHeight = `max(100%, ${target + box.clientHeight}px)`
    box.scrollTop = target
    return
  }
}

/** Shows one version alone. The lists show its title, too. */
export function useChoice({ id }: Article) {
  const setTitles = useTitles(id)
  return (isOriginal: boolean) => {
    switchTo(() => {
      comparing.set(undefined)
      preferOriginal(id, isOriginal)
    })
    // Also before there is a title to choose, so that a later one and the other devices know of it.
    void setTitles(isOriginal)
  }
}

/** Shows the original below each paragraph, or takes it away again. */
export async function compare(id: string, isWanted: boolean): Promise<void> {
  await TextComparison.prepare()?.catch(() => {})
  switchTo(() => {
    comparing.set(isWanted ? id : undefined)
    if (isWanted) hideEdits(id)
  })
}

export const isFromBeforeEdit = ({ change, editedAt }: Article) =>
  Boolean(change?.content) && (change?.createdAt ?? 0) < (editedAt ?? 0)

/** The text of an article, and when AI has rewritten it, both versions and the difference between them. */
export function ArticleText({
  article,
  version,
  coming,
  start,
  players,
  end,
  children: content,
}: {
  article: Article
  version: Version
  /**
   * A version that is still being written: what is there of it, and what to show until its first paragraph comes.
   */
  coming?: { text: string; until?: ReactNode }
  /** What there is to know before one reads the AI version. */
  start?: ReactNode
  /** What the original has to hear or to watch. It stays there in the comparison, too. */
  players: ReactNode
  /** What follows below the AI version. */
  end?: ReactNode
  /** The original. */
  children: ReactNode
}) {
  const choose = useChoice(article)
  // Its last paragraph comes when nothing is on its way any more. Later, the whole text is just there.
  const [wasComing, setWasComing] = useState(false)
  if (wasComing !== Boolean(coming) && (coming || version !== 'ai')) setWasComing(!wasComing)
  const { id, change } = article
  const { original, length } = useMemo(() => {
    const original = change?.content ? parseContent(shownText(article), article.url) : []
    return { original, length: lengthChange(toText(original), change?.content ?? '') }
  }, [change?.content, article])
  const text = coming ? coming.text : (change?.content ?? undefined)
  if (text === undefined) return content
  // The buttons for the versions come together with the text, because they would push down what someone is reading.
  if (!text && coming?.until && version !== 'original')
    return (
      <div className="written">
        {coming.until}
        {end}
      </div>
    )
  const isOld = !start && isFromBeforeEdit(article)
  // They are about the version that is there, and not about one that takes its place.
  const isAnew = change?.isOutdated && text !== change.content
  const size = change?.lacksRest ? t('only the beginning') : length
  const facts =
    change?.content && !isAnew
      ? [isOld && t('From before the edit'), change.contentModel, size].filter(Boolean).join(', ')
      : undefined
  return (
    <>
      <div className="versions">
        <Segments
          label={t('Version')}
          value={version}
          options={[
            ['ai', t('AI version')],
            ['original', t('Original')],
            ['compare', t('Compare'), !change?.content],
          ]}
          onChange={(next) =>
            next === 'compare' ? void compare(id, true) : choose(next === 'original')
          }
        />
        {/* As high as one line from the start, because someone may be reading below it when the facts come. */}
        <span className={cx('facts', version === 'compare' && 'facts-shown')} title={facts}>
          {facts ?? '\u00a0'}
        </span>
      </div>
      {version === 'original' ? (
        <div data-version>{content}</div>
      ) : (
        <>
          {start}
          {players}
        </>
      )}
      {version === 'ai' && (
        <div className={cx('written', wasComing && 'coming')} data-version>
          <AiText text={text} />
          {end}
        </div>
      )}
      {version === 'compare' && change?.content && (
        <div className="grid grid-cols-1 gap-7" data-version>
          <TextComparison before={original} after={change.content} lang={langOf(article)} />
          {change.contentPrompt && <Prompt text={change.contentPrompt} />}
        </div>
      )}
    </>
  )
}

/** The article whose edits are on the screen in place of its text. */
const showingEdits = store<string | undefined>(undefined)
export const hideEdits = (id: string) => showingEdits.set((now) => (now === id ? undefined : now))

/** Says that the website has changed the text, and leads to what was changed. */
export function Edited({ article: { id, editedAt, editedSinceRead } }: { article: Article }) {
  const isOpen = showingEdits.use() === id
  // It stays while the article is open, although reading it again already counts.
  const [isNews, setNews] = useState(editedSinceRead)
  if (editedSinceRead && !isNews) setNews(true)
  const [openedAt] = useState(Date.now)
  const [isShort, setShort] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  // Someone may be reading when the edit comes. The text below must not move for words that need a line of their own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: later edits find the words already there
  useLayoutEffect(() => {
    if (!isNews || (editedAt ?? 0) <= openedAt) return
    const topOf = (element?: Element | null) => element?.getBoundingClientRect().top ?? 0
    setShort(topOf(button.current) > topOf(button.current?.previousElementSibling))
  }, [isNews])
  useEffect(() => () => hideEdits(id), [id])
  if (!editedAt) return null
  return (
    <button
      ref={button}
      type="button"
      className="link"
      data-edits
      title={`${t('What the website has changed')} (e)`}
      aria-expanded={isOpen}
      onClick={async () => {
        await Versions.prepare()?.catch(() => {})
        // It takes the place of the comparison, so the buttons for that must not look as if it was still on.
        if (!isOpen) comparing.set(undefined)
        showingEdits.set(isOpen ? undefined : id)
      }}
    >
      {isNews && !isShort ? t('Edited since you read it') : t('Edited')}
    </button>
  )
}

/** The text of an article, or on demand what its website has changed in it. */
export const WithEdits = ({ article, children }: { article: Article; children: ReactNode }) =>
  showingEdits.use() === article.id ? <Versions article={article}>{children}</Versions> : children
