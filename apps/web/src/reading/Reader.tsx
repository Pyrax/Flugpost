import {
  askForWhole,
  readAloud,
  useParts,
  useReadOnOpen,
  useWholeArticle,
} from '@flugpost/app/article'
import { compareQuestion, openChat } from '@flugpost/app/chat'
import { guessLanguage, langOf } from '@flugpost/app/content'
import { queries, queryOf, useClient, useData, useRun } from '@flugpost/app/data'
import { longTime, plural, t } from '@flugpost/app/language'
import { ruleAbout } from '@flugpost/app/rule-about'
import { choices, useSettings } from '@flugpost/app/settings'
import { rememberPlace, shown } from '@flugpost/app/shown'
import { canListen } from '@flugpost/app/speech'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import { useTranslation } from '@flugpost/app/translation'
import { inVersion, preferOriginal } from '@flugpost/app/versions'
import type { Article, Input } from '@flugpost/core'
import {
  ALargeSmall,
  ArrowLeft,
  ArrowRight,
  BellRing,
  Bookmark,
  ChevronsDown,
  Columns2,
  Ellipsis,
  ExternalLink,
  EyeOff,
  FileDown,
  FileText,
  Link,
  MailOpen,
  MessageCircle,
  NotebookPen,
  Puzzle,
  Send,
  Share2,
  Sparkles,
  Volume2,
  WandSparkles,
} from 'lucide-react'
import { type ComponentType, useEffect, useRef, useState } from 'react'
import { goBack, navigate, pathOf, type Route } from '../app/router.ts'
import { play } from '../app/sound.ts'
import { usePageTitle } from '../app/title.ts'
import { ArticlePanels, runArticleAction, usePlugins } from '../plugins/host.tsx'
import { Button, cx, IconButton, Loading, Photo, Problem, Spinner } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { canShare, useArticleActions } from './actions.ts'
import { ArticleText, compare, TitleChange, useIsComparing, useVersion } from './Change.tsx'
import { AiText, Content } from './Content.tsx'
import { PullForMore } from './Pulls.tsx'
import { sendTo } from './SendTo.tsx'
import { neighbor, openNeighbor } from './shown.ts'
import { Translating } from './Translating.tsx'

export type Hero = ComponentType<{ article: Article }>

/** The article whose rewrite is being written right now. */
const rewriting = store<string | undefined>(undefined)

export function Reader({
  id,
  list,
  hero,
  alone,
}: {
  id: string
  /** Where the article was opened, and where "Back" leads. */
  list: Route
  hero: Hero
  alone?: boolean
}) {
  const { data: article, error, refetch } = useData('articles.get', { id })
  const scroller = useRef<HTMLElement>(null)
  useReadOnOpen(id)
  useEffect(() => {
    rememberPlace({ view: list.view, id: list.id }, id)
  }, [list.view, list.id, id])
  usePageTitle(article?.title)
  useTracking(id)
  usePrefetchNext(id)

  // biome-ignore lint/correctness/useExhaustiveDependencies: another article starts at its top
  useEffect(() => {
    scroller.current?.scrollTo(0, 0)
    // Whoever uses a keyboard or a screen reader continues in the article and not in the list.
    scroller.current?.focus({ preventScroll: true })
  }, [id])

  return (
    <article className="pane article">
      <Toolbar article={article} list={list} alone={alone} />
      <section
        ref={scroller}
        className="pane-scroll reader"
        aria-label={article?.title ?? t('Article')}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling area must be reachable by keyboard
        tabIndex={0}
      >
        {error ? (
          <Problem error={error} retry={() => void refetch()} />
        ) : article ? (
          <Body key={article.id} article={article} list={list} hero={hero} />
        ) : (
          <Loading />
        )}
      </section>
    </article>
  )
}

function Body({ article, list, hero: Hero }: { article: Article; list: Route; hero: Hero }) {
  const actions = useArticleActions()
  const { data: settings } = useData('settings.get')
  const whole = useWholeArticle(article)
  // While the rest of the article is on its way, its reading time has a place already.
  const [isLate] = useState(!article.minutes && whole.isComing)
  const [minutes] = useState(article.minutes)

  const version = useVersion(article.id)
  const isOriginal = version === 'original'
  const translation = useTranslation(article, whole.state !== 'loading' && !isOriginal)
  const note = translation && <Translating {...translation} />
  /** Without a single paragraph, there is only the original to read. */
  const hasFailed = Boolean(translation?.problem && !translation.text)
  const isGrowing = whole.isComing || Boolean(translation && !translation.problem && !isOriginal)
  const hasSwitch = Boolean(article.change?.content || (translation && !hasFailed))
  const head = hasSwitch ? inVersion(article, isOriginal) : article

  return (
    <div className="reader-body">
      {article.imageUrl && <Hero article={article} />}
      <div className="reader-text">
        <header>
          <h1 className="reader-title head" lang={langOf(head, 'title')} dir="auto">
            {head.title || t('Untitled')}
          </h1>
          <div className="mt-3 flex flex-wrap gap-x-2.5 gap-y-1 text-[0.9375rem] text-muted">
            <a
              href={pathOf({ view: 'feed', id: article.feedId })}
              className="font-semibold text-ink hover:underline"
            >
              {article.feedTitle}
            </a>
            <time dateTime={new Date(article.publishedAt).toISOString()}>
              {longTime(article.publishedAt)}
            </time>
            {article.author && <span>{article.author}</span>}
            {(minutes || isLate) && (
              <span className={cx('transition-opacity', !article.minutes && 'opacity-0')}>
                {t('{n} min', { n: article.minutes ?? 10 })}
              </span>
            )}
          </div>
          <TitleChange article={head} hasSwitch={hasSwitch} />
          <Others article={article} list={list} />
        </header>
        <div className="mt-7">
          <ArticleText
            article={article}
            version={version}
            coming={translation && !hasFailed ? { text: translation.text, note } : undefined}
          >
            {hasFailed && note}
            <Text article={article} whole={whole} showsMinutes={!minutes && !isLate} />
          </ArticleText>
        </div>
        {whole.state !== 'loading' && !isGrowing && <ArticlePanels id={article.id} />}
        <Note article={article} />
        {!isGrowing && (
          <footer className="reader-end flex flex-wrap items-center gap-x-6 border-line border-t pt-2 text-[0.9375rem] text-muted">
            {article.url && (
              <a href={article.url} target="_blank" rel="noopener noreferrer" className={way}>
                {t('Read on the website')} <ExternalLink />
              </a>
            )}
            {settings?.markdown.vault && (
              <button
                type="button"
                className={way}
                onClick={() => void actions.openInObsidian(article.id, settings.markdown.vault)}
              >
                {t('Open in Obsidian')} <NotebookPen />
              </button>
            )}
            <Next />
          </footer>
        )}
      </div>
      <PullForMore ask={whole.canAsk ? () => void whole.load() : undefined} />
    </div>
  )
}

/** What the feed sent stays at the top. The whole article follows below it, by itself or on demand. */
function Text({
  article,
  whole: { state, isComing, note, load },
  showsMinutes,
}: {
  article: Article
  whole: ReturnType<typeof useWholeArticle>
  /** The facts at the top do not tell how long the whole article is. */
  showsMinutes: boolean
}) {
  const { start, rest, goesOn } = useParts(article)
  const lang = langOf(article)
  const [wasWhole] = useState(state === 'here')
  return (
    <div className="grid grid-cols-1 gap-5">
      <Content nodes={start} lang={lang} />
      {isComing ? (
        <p className="rest" role="status">
          <Spinner /> {t('Loading the whole article')}
        </p>
      ) : (
        rest.length > 0 &&
        !goesOn && (
          <p className="rest">
            {t('The whole article')}
            {showsMinutes && article.minutes && <span>{t('{n} min', { n: article.minutes })}</span>}
          </p>
        )
      )}
      {rest.length > 0 && (
        <div className={cx('grid grid-cols-1 gap-5', !wasWhole && 'appear')}>
          <Content nodes={rest} lang={lang} />
        </div>
      )}
      {state === 'refused' ? (
        <p className="text-[0.9375rem] text-muted" role="status">
          {note}{' '}
          {article.more !== 'no' && (
            <button
              type="button"
              className="ms-1 text-accent underline-offset-4 hover:underline"
              onClick={() => void load()}
            >
              {t('Try again')}
            </button>
          )}
        </p>
      ) : (
        state !== 'here' &&
        !isComing && (
          <Button
            look="solid"
            data-whole
            className="justify-self-start"
            disabled={state === 'loading'}
            onClick={() => void load()}
          >
            {state === 'loading' ? <Spinner /> : <ChevronsDown className="size-[1.1rem]" />}
            {t(state === 'loading' ? 'Loading the whole article' : 'Read the whole article')}
          </Button>
        )
      )}
    </div>
  )
}

/** Where to go after reading. It is there for whoever looks for it, and does not call for attention. */
const way =
  'inline-flex min-h-12 items-center gap-1.5 underline-offset-4 hover:text-ink hover:underline [&_svg]:size-3.5'

function Next() {
  shown.use()
  if (!neighbor(1)) return null
  return (
    <button type="button" className={cx(way, 'ms-auto text-ink')} onClick={() => openNeighbor(1)}>
      {t('Next article')} <ArrowRight />
    </button>
  )
}

/** The same story in other outlets, each with its own title. */
function Others({ article, list }: { article: Article; list: Route }) {
  const [open, setOpen] = useState(false)
  const { data: feeds } = useData('feeds.list')
  const { data: ai } = useData('ai.state')
  if (article.others.length === 0) return null
  const names = new Map(feeds?.feeds.map(({ id, title }) => [id, title]))
  const [first, second] = article.others
  const name = (!second && names.get(first?.feedId ?? '')) || ''
  return (
    <div className="mt-4 rounded-ui border border-line">
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-start font-semibold text-[0.9375rem]"
        onClick={() => setOpen(!open)}
      >
        <span className="wrap-anywhere">
          {/* A longer name would fill the first screen of a phone. */}
          {name && name.length < 40
            ? t('{name} also reports on this', { name })
            : plural(
                article.others.length,
                '{n} other article on this story',
                '{n} other articles on this story',
              )}
        </span>
        <ArrowRight className={cx('size-4 flex-none transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="border-line border-t px-4 py-1">
          {article.others.map((other) => (
            <a
              key={other.id}
              href={pathOf({ ...list, article: other.id })}
              className="grid grid-cols-1 gap-0.5 border-line py-2.5 not-first:border-t hover:underline"
            >
              <span className="wrap-anywhere text-muted text-sm">{names.get(other.feedId)}</span>
              <span
                className="outside font-medium leading-snug"
                lang={guessLanguage(other.title) ?? langOf(article)}
                dir="auto"
              >
                {other.title}
              </span>
            </a>
          ))}
          {ai?.ready.chat && (
            <Button
              small
              className="my-2.5"
              onClick={() => openChat({ articleId: article.id, send: compareQuestion() })}
            >
              <Sparkles className="size-4 text-ai" />
              {t('Compare the opinions')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/** The article whose note is being written. */
export const noteEditor = store<string | undefined>(undefined)

const readerBox = () => document.querySelector('.reader')

/** A note in Markdown. It is saved with the article, also into the Obsidian folder. */
function Note({ article }: { article: Article }) {
  const run = useRun()
  const open = noteEditor.use() === article.id
  const [draft, setDraft] = useState<string>()
  const [known, setKnown] = useState(article.noteText)
  if (known !== article.noteText) {
    setKnown(article.noteText)
    // The article has the draft now, or something newer. Until then, without a connection, it is only here.
    if (!open) setDraft(undefined)
  }
  const text = draft ?? article.noteText
  const box = useRef<HTMLTextAreaElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  /** Where someone was in the text before they wrote a note. */
  const place = useRef(0)
  useEffect(() => {
    if (open) {
      place.current = readerBox()?.scrollTop ?? 0
      box.current?.focus()
      // Notes grow at the end.
      box.current?.setSelectionRange(box.current.value.length, box.current.value.length)
      box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [open])
  const keep = async () => {
    if (text.trim() === article.noteText.trim()) return
    if ((await run('articles.note', { id: article.id, text })) === false) return
    play('save')
    toast(t('Note saved'))
  }
  const latest = useRef(keep)
  latest.current = keep
  // Going on to another article or closing the window must not lose what was written.
  useEffect(() => {
    if (!open) return
    const onHide = () => document.hidden && void latest.current()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      void latest.current()
      if (noteEditor.get() === article.id) noteEditor.set(undefined)
    }
  }, [open, article.id])
  if (!open && !article.noteText) return null
  const save = () => {
    noteEditor.set(undefined)
    requestAnimationFrame(() => {
      // The keys j, k and s work again without a click.
      editButton.current?.focus({ preventScroll: true })
      readerBox()?.scrollTo(0, place.current)
    })
  }
  return (
    <section className="note">
      <h2 className="mb-2 font-semibold text-sm">{t('Your note')}</h2>
      {open ? (
        <div className="grid gap-2">
          <textarea
            ref={box}
            className="input"
            aria-label={t('Your note')}
            placeholder={t('Markdown works here')}
            value={text}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Escape' ||
                (event.key === 'Enter' && (event.metaKey || event.ctrlKey))
              ) {
                event.stopPropagation()
                save()
              }
            }}
          />
          <Button look="solid" small className="justify-self-start" onClick={save}>
            {t('Save the note')}
          </Button>
        </div>
      ) : (
        <>
          <AiText text={article.noteText} />
          <Button
            ref={editButton}
            small
            className="mt-3"
            onClick={() => noteEditor.set(article.id)}
          >
            {t('Edit the note')}
          </Button>
        </>
      )}
    </section>
  )
}

/** Larger or smaller text, chosen while the article can be seen. */
function useTextSize() {
  const { settings, set } = useSettings()
  const sizes = choices.textSize()
  const size = sizes.findIndex(([value]) => value === settings?.textSize)
  const resize = (step: 1 | -1) => {
    const [textSize] = sizes[size + step] ?? []
    return textSize && size >= 0 ? () => void set({ textSize }) : undefined
  }
  return {
    steps: t('Text size'),
    icon: <ALargeSmall />,
    value: sizes[size]?.[1] ?? '',
    less: resize(-1),
    more: resize(1),
  }
}

function Rewrite({ article: { id } }: { article: Article }) {
  const run = useRun()
  const { data: settings } = useData('settings.get')
  const { data: ai } = useData('ai.state')
  const busy = rewriting.use()
  const rewrite = async (style: Input<'articles.rewrite'>['style']) => {
    if (!ai?.ready.texts) return navigate({ view: 'settings', id: 'ai' })
    rewriting.set(id)
    const language = style === 'translate' ? settings?.ai.language || 'English' : undefined
    const done = await run(
      'articles.rewrite',
      { id, style, language },
      t('The AI is writing its version'),
    )
    if (done) {
      queries.setQueryData(['articles.get', { id }], done)
      preferOriginal(id, false)
    }
    rewriting.set((now) => (now === id ? undefined : now))
  }
  return (
    <Menu
      label={t('Rewrite with AI')}
      trigger={busy === id ? <Spinner /> : <WandSparkles className="size-[1.15rem]" />}
      items={[
        {
          heading: ai?.ready.texts
            ? t('Rewrite with AI. The original stays.')
            : t('This needs an AI'),
        },
        { label: t('Main points'), run: () => void rewrite('points') },
        { label: t('Shorter'), run: () => void rewrite('shorten') },
        { label: t('Simpler words'), run: () => void rewrite('simplify') },
        {
          label: t('In {language}', { language: settings?.ai.language || t('English') }),
          run: () => void rewrite('translate'),
        },
        !ai?.ready.texts && 'line',
        !ai?.ready.texts && {
          label: t('Connect an AI'),
          run: () => navigate({ view: 'settings', id: 'ai' }),
        },
      ]}
    />
  )
}

/** In reach wherever someone is in the text. The switch above it does the same. */
function Compare({ id }: { id: string }) {
  const isOn = useIsComparing(id)
  return (
    <IconButton
      label={t('Compare with the original')}
      aria-pressed={isOn}
      onClick={() => void compare(id, !isOn)}
    >
      <Columns2 className="size-[1.1rem]" />
    </IconButton>
  )
}

function Toolbar({ article, list, alone }: { article?: Article; list: Route; alone?: boolean }) {
  const actions = useArticleActions()
  const { data: settings } = useData('settings.get')
  const textSize = useTextSize()
  const plugins = usePlugins()
  const client = useClient()

  return (
    <div className="reader-tools">
      <Button
        look="quiet"
        className={cx('back', !alone && 'back-phone')}
        onClick={() => goBack(list)}
      >
        <ArrowLeft className="size-5" /> {t('Back')}
      </Button>
      {article && (
        <div className="ms-auto flex items-center gap-0.5">
          {/* The first one, so that the others stay in their place when it comes. */}
          {article.change?.content && <Compare id={article.id} />}
          <Button
            look="quiet"
            aria-pressed={article.bookmarked}
            className={cx(article.bookmarked && 'text-accent')}
            title={`${t(article.bookmarked ? 'Remove the bookmark' : 'Bookmark')} (s)`}
            onClick={() => void actions.bookmark(article.id, !article.bookmarked)}
          >
            <Bookmark className={cx('size-[1.1rem]', article.bookmarked && 'fill-current')} />
            <span className="tool-label">
              <span className={cx(article.bookmarked && 'invisible')}>{t('Bookmark')}</span>
              <span className={cx(!article.bookmarked && 'invisible')}>{t('Bookmarked')}</span>
            </span>
          </Button>
          <Button
            look="quiet"
            title={`${t('Ask the assistant')} (a)`}
            onClick={() => openChat({ articleId: article.id })}
          >
            <MessageCircle className="size-[1.1rem] text-ai" />
            <span className="tool-label">{t('Ask')}</span>
          </Button>
          <Rewrite article={article} />
          <Menu
            label={t('More')}
            trigger={<Ellipsis className="size-5" />}
            items={[
              textSize,
              'line',
              {
                label: t('Open the website'),
                icon: <ExternalLink />,
                disabled: !article.url,
                run: () => actions.openOriginal(article),
              },
              !article.full && {
                label: t('Load the whole article'),
                icon: <FileText />,
                disabled: !article.url,
                run: () => void askForWhole(client, article.id),
              },
              canListen() && {
                label: t('Read aloud'),
                icon: <Volume2 />,
                run: () => void readAloud(client, article),
              },
              {
                label: t('Mark as unread'),
                icon: <MailOpen />,
                run: () => {
                  void actions.readStory(article, false)
                  goBack(list)
                },
              },
              {
                label: t('Write a note'),
                icon: <NotebookPen />,
                run: () => noteEditor.set(article.id),
              },
              {
                label: t('Send to'),
                icon: <Send />,
                run: () => sendTo.set(article.id),
              },
              'line',
              {
                label: t('Mute a topic'),
                icon: <EyeOff />,
                run: () => ruleAbout.set({ kind: 'mute', article }),
              },
              {
                label: t('Alert for a topic'),
                icon: <BellRing />,
                run: () => ruleAbout.set({ kind: 'alert', article }),
              },
              'line',
              {
                label: t('Copy the link'),
                icon: <Link />,
                disabled: !article.url,
                run: () => void actions.copyLink(article),
              },
              canShare() && {
                label: t('Share'),
                icon: <Share2 />,
                disabled: !article.url,
                run: () => actions.share(article),
              },
              {
                label: t('Copy as Markdown'),
                icon: <FileText />,
                run: () => void actions.copyMarkdown(article.id),
              },
              {
                label: t('Save as Markdown file'),
                icon: <FileDown />,
                run: () => void actions.saveMarkdown(article.id),
              },
              Boolean(settings?.markdown.vault || settings?.markdown.folder) && {
                label: t('Open in Obsidian'),
                icon: <NotebookPen />,
                run: () => void actions.openInObsidian(article.id, settings?.markdown.vault ?? ''),
              },
              plugins.some(({ hooks }) => hooks.articleActions.length > 0) && 'line',
              ...plugins.flatMap((plugin) =>
                plugin.hooks.articleActions.map((action) => ({
                  label: action.title,
                  hint: plugin.name,
                  icon: <Puzzle />,
                  run: () => void runArticleAction(client, plugin, action.id, article.id),
                })),
              ),
            ]}
          />
        </div>
      )}
    </div>
  )
}

/** Whoever only passes an article on the way to the next one has not read it. */
const glance = 3

/** Remembers that an article was opened, and for how long. */
function useTracking(id: string) {
  const client = useClient()
  useEffect(() => {
    let since = performance.now()
    let seconds = 0
    // Someone who walked away did not read for hours.
    let left = 1200
    let isOpened = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const send = () => {
      const now = performance.now()
      seconds += (now - since) / 1000
      since = now
      const read = Math.min(seconds, left)
      if (read < (isOpened ? 1 : glance)) return
      isOpened = true
      seconds = 0
      left -= read
      void client.call('articles.track', { id, seconds: read }).catch(() => {})
    }
    // It counts at once and not only at the end, because a page may be gone before it can tell.
    const wait = () => {
      since = performance.now()
      if (!isOpened) timer = setTimeout(send, (glance - seconds) * 1000 + 50)
    }
    const stop = () => {
      clearTimeout(timer)
      send()
    }
    const onChange = () => (document.hidden ? stop() : wait())
    if (!document.hidden) wait()
    document.addEventListener('visibilitychange', onChange)
    return () => {
      document.removeEventListener('visibilitychange', onChange)
      if (!document.hidden) stop()
    }
  }, [client, id])
}

function usePrefetchNext(id: string) {
  const client = useClient()
  // biome-ignore lint/correctness/useExhaustiveDependencies: another article has another neighbor
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = neighbor(1)
      if (next) void queries.prefetchQuery(queryOf(client, 'articles.get', { id: next }))
    }, 500)
    return () => clearTimeout(timer)
  }, [client, id])
}

/** The plain photo above an article. Themes replace it with their own. */
export const PlainHero: Hero = ({ article }) => (
  <Photo src={article.imageUrl} eager className="hero" />
)
