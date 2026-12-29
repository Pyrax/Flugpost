import {
  askForWhole,
  isComic,
  lookForEdits,
  readAloud,
  useReadOnOpen,
  useWholeArticle,
} from '@flugpost/app/article'
import { compareQuestion, openChat } from '@flugpost/app/chat'
import { guessLanguage, langOf } from '@flugpost/app/content'
import {
  knownArticle,
  patchArticles,
  queries,
  queryOf,
  useClient,
  useData,
  useRun,
} from '@flugpost/app/data'
import { discussionOf } from '@flugpost/app/discussion'
import { longTime, plural, t } from '@flugpost/app/language'
import { ruleAbout } from '@flugpost/app/rule-about'
import { rememberPlace, shown } from '@flugpost/app/shown'
import { canListen } from '@flugpost/app/speech'
import { toast } from '@flugpost/app/toast'
import type { Article, ArticleRow, Client } from '@flugpost/core'
import { noted, withLines } from '@flugpost/core/content/note'
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  Bookmark,
  Ellipsis,
  ExternalLink,
  EyeOff,
  FileDown,
  FileText,
  Link,
  Mail,
  MessageCircle,
  MessagesSquare,
  NotebookPen,
  Puzzle,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  TextQuote,
  Volume2,
} from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { onLeave } from '../app/leave.ts'
import { platform, smooth } from '../app/platform.ts'
import { goBack, pathOf, type Route } from '../app/router.ts'
import { play } from '../app/sound.ts'
import { usePageTitle } from '../app/title.ts'
import { useComing } from '../app/told.ts'
import { usePlugins } from '../plugins/enabled.ts'
import { ArticlePanels, runArticleAction } from '../plugins/host.tsx'
import { Button, cx, Empty, IconButton, Loading, Problem } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { canShare, openPage, useArticleActions } from './actions.ts'
import { compare, Edited, TitleChange, useIsComparing } from './Change.tsx'
import { AiText } from './Content.tsx'
import { Discussion } from './Discussion.tsx'
import { dropDraft, keepDraft } from './draft.ts'
import { isPrivate } from './Email.tsx'
import { useJumps } from './jumps.ts'
import { LargePicture } from './LargePicture.tsx'
import { type Hero, noteEditor, sendTo, useSameLine, useTextSize } from './open.tsx'
import { PullForMore } from './Pulls.tsx'
import './reader-bar.css'
import { Rewrite } from './Rewrite.tsx'
import { neighbor, openNeighbor } from './shown.ts'
import { useText } from './Text.tsx'
import { useTracking } from './tracking.ts'

export function Reader({
  id,
  list,
  hero: Hero,
  alone,
}: {
  id: string
  /** Where the article was opened, and where "Back" leads. */
  list: Route
  hero: Hero
  alone?: boolean
}) {
  const { data: article, error, refetch } = useData('articles.get', { id })
  // A list has the title and the summary already, also when the text takes a while or does not come.
  const known = article ?? knownArticle(id)
  // An article without a word may be a comic. Only its text tells, and nothing should come and go.
  const mayHaveHero = article ? !isComic(article) : Boolean(known?.excerpt)
  const hasHero = Boolean(known?.imageUrl) && mayHaveHero
  const scroller = useRef<HTMLElement>(null)
  useReadOnOpen(id, Boolean(article))
  useEffect(() => {
    rememberPlace({ view: list.view, id: list.id }, id)
  }, [list.view, list.id, id])
  usePageTitle(known?.title)
  useTracking(id)
  usePrefetchNext(id)
  useJumps(scroller, id)
  useSameLine(() => scroller.current)

  // biome-ignore lint/correctness/useExhaustiveDependencies: another article starts at its top
  useEffect(() => {
    scroller.current?.scrollTo(0, 0)
    // Whoever uses a keyboard or a screen reader continues in the article and not in the list.
    scroller.current?.focus({ preventScroll: true })
  }, [id])

  const { isComing, problem, again } = useComing(id)
  const wait =
    !error || isComing ? (
      <Loading />
    ) : problem ? (
      <Problem error={problem} retry={again} />
    ) : (
      <Missing id={id} list={list} error={error} retry={() => void refetch()} />
    )
  return (
    <article className="pane article">
      <Toolbar article={article} list={list} alone={alone} />
      <section
        ref={scroller}
        className="pane-scroll reader"
        aria-label={known?.title ?? t('Article')}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling area must be reachable by keyboard
        tabIndex={0}
      >
        {known ? (
          <div key={known.id} className="reader-body">
            {hasHero && <Hero article={known} />}
            {article ? (
              <Body article={article} list={list} />
            ) : (
              <Known article={known}>{wait}</Known>
            )}
          </div>
        ) : (
          wait
        )}
      </section>
      {article && <LargePicture key={article.id} photo={article.imageUrl} />}
    </article>
  )
}

/** A summary stays longer than most of its articles, and still knows where they were. */
function Missing({
  id,
  list,
  error,
  retry,
}: {
  id: string
  list: Route
  error: Error
  retry: () => void
}) {
  const isGone = (error as { status?: number }).status === 404
  const enabled = isGone && list.view === 'summaries' && Boolean(list.id)
  const { data } = useData('summaries.get', { id: list.id ?? '' }, { enabled })
  const source = data?.sources.find((source) => source.id === id)
  if (!source?.url) return <Problem error={error} retry={isGone ? undefined : retry} />
  return (
    <Empty
      title={source.title}
      action={
        <a
          className="button button-solid"
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('Read on the website')} <ExternalLink className="size-4" />
        </a>
      }
    >
      {t('Flugpost deletes articles after a while, but the website may still have this one.')}
    </Empty>
  )
}

/** What a list knows about an article, above the word that the rest is on its way or why it is not. */
function Known({ article, children }: { article: ArticleRow; children: ReactNode }) {
  const { data } = useData('feeds.list')
  return (
    <div className="reader-text">
      <h1 className="reader-title head" lang={langOf(article, 'title')} dir="auto">
        {article.title || t('Untitled')}
      </h1>
      <div className="mt-3 flex flex-wrap gap-x-2.5 gap-y-1 text-[0.9375rem] text-muted">
        <span className="font-semibold text-ink">
          {data?.feeds.find((feed) => feed.id === article.feedId)?.title}
        </span>
        <time dateTime={new Date(article.publishedAt).toISOString()}>
          {longTime(article.publishedAt)}
        </time>
      </div>
      <Discussion article={article} />
      <div className="prose mt-7" lang={langOf(article, 'excerpt')} dir="auto">
        <p>{article.excerpt}</p>
      </div>
      {children}
    </div>
  )
}

function Body({ article, list }: { article: Article; list: Route }) {
  const actions = useArticleActions()
  const { data: settings } = useData('settings.get')
  const whole = useWholeArticle(article)
  // While the rest of the article is on its way, its reading time has a place already.
  const [isLate] = useState(!article.minutes && whole.isComing)
  const [minutes] = useState(article.minutes)

  const { head, hasSwitch, isGrowing, text } = useText(article, whole, !minutes && !isLate)
  const discussion = discussionOf(article)

  return (
    <>
      <div className="reader-text">
        <header>
          <h1 className="reader-title head" lang={langOf(head, 'title')} dir="auto">
            {head.title || t('Untitled')}
          </h1>
          <div className="wrap-anywhere mt-3 flex flex-wrap gap-x-2.5 gap-y-1 text-[0.9375rem] text-muted">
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
            <Edited article={article} />
          </div>
          <Discussion article={article} />
          <TitleChange article={head} hasSwitch={hasSwitch} />
          <Others article={article} list={list} />
        </header>
        <div className="mt-7">{text}</div>
        {whole.state !== 'loading' && !isGrowing && !isPrivate(article) && (
          <ArticlePanels id={article.id} />
        )}
        <Note article={article} />
        {!isGrowing && (
          <footer className="reader-end flex flex-wrap items-center gap-x-6 border-line border-t pt-2 text-[0.9375rem] text-muted">
            {article.url && !discussion?.isItself && (
              <a href={article.url} target="_blank" rel="noopener noreferrer" className={way}>
                {t('Read on the website')} <ExternalLink />
              </a>
            )}
            {discussion && (
              <a href={discussion.url} target="_blank" rel="noopener noreferrer" className={way}>
                {discussion.label} <ExternalLink />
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
    </>
  )
}

/** Where to go after reading. It is there for whoever looks for it, and does not call for attention. */
const way =
  'wrap-anywhere inline-flex min-h-12 items-center gap-1.5 underline-offset-4 hover:text-ink hover:underline [&_svg]:size-3.5 [&_svg]:flex-none'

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
  // Of an email, it is the same one in another feed.
  if (article.others.length === 0 || article.mail) return null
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
              lang={guessLanguage(other.title) ?? langOf(article)}
            >
              <span className="wrap-anywhere text-muted text-sm">{names.get(other.feedId)}</span>
              <span className="outside wrap-anywhere font-medium leading-snug" dir="auto">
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

const readerBox = () => document.querySelector<HTMLElement>('.reader')

/** A note in Markdown. It is saved with the article, also into the Obsidian folder. */
function Note({ article }: { article: Article }) {
  const run = useRun()
  const { id } = article
  const open = noteEditor.use() === id
  const [draft, setDraft] = useState<string>()
  /** What the draft was written on: the note as it was then, or what was saved last. */
  const [base, setBase] = useState('')
  const [known, setKnown] = useState(article.noteText)
  if (known !== article.noteText) {
    const isThere = draft?.trim() === article.noteText.trim()
    setKnown(article.noteText)
    if (draft !== undefined && isThere) setBase(draft)
    // The article has the draft now, or something newer. In an open field, only what was typed since the last save stays.
    // The same text stays as well, because the cursor may be in the middle of it.
    if (!open || (draft === base && !isThere)) setDraft(undefined)
  }
  const text = draft ?? article.noteText
  const box = useRef<HTMLTextAreaElement>(null)
  /** Where someone was in the text before they wrote a note. */
  const place = useRef(0)
  useEffect(() => {
    if (open) {
      place.current = readerBox()?.scrollTop ?? 0
      // Safari and the Linux app would scroll to it by themselves, and only as far as its first line.
      box.current?.focus({ preventScroll: true })
      // Notes grow at the end.
      box.current?.setSelectionRange(box.current.value.length, box.current.value.length)
      // On the way there, a translation that is still growing would push it out of sight.
      const isGrowing = document.querySelector('.coming')
      box.current?.scrollIntoView({ block: 'center', behavior: isGrowing ? 'instant' : smooth() })
    }
  }, [open])
  const write = async (text: string, before: string) => {
    const done = await run('articles.note', { id: article.id, text, before })
    if (done === false) return false
    // Without a connection, there is no answer yet. With one, it also has what another device wrote in the meantime.
    const noteText = done?.text ?? text.trim()
    patchArticles([article.id], noted(noteText))
    return true
  }
  const keep = async () => {
    const isSaved = text === base || text.trim() === article.noteText.trim()
    if (!isSaved && !(await write(text, base))) return
    if (draft !== undefined) dropDraft({ id, text, before: base })
    if (isSaved) return
    setBase(text)
    const isGone = !text.trim()
    play(isGone ? 'done' : 'save')
    if (isGone) toast(t('Note removed'), { undo: () => void write(base, '') })
    else toast(t('Note saved'))
  }
  const latest = useRef(keep)
  latest.current = keep
  // A computer can end the app before it saves anything. Someone who only made an empty line has changed nothing.
  const isUnsaved = open && draft !== undefined && draft.trim() !== base.trim()
  useEffect(() => {
    if (!open || draft === undefined || !platform().computer) return
    if (isUnsaved) keepDraft({ id, text: draft, before: base })
    else dropDraft()
  }, [open, isUnsaved, id, draft, base])
  // Going on to another article or closing the window must not lose what was written.
  useEffect(() => {
    if (!open) return
    const forget = onLeave(() => latest.current())
    return () => {
      forget()
      void latest.current()
      if (noteEditor.get() === article.id) noteEditor.set(undefined)
    }
  }, [open, article.id])
  if (!open && !article.noteText) return null
  const save = () => {
    // Whoever saves both texts as they are is fine with them.
    if (article.isNoteJoined && text.trim() === article.noteText)
      void write(article.noteText, article.noteText)
    noteEditor.set(undefined)
    requestAnimationFrame(() => {
      // The keys j, k and s work again without a click.
      const reader = readerBox()
      reader?.focus({ preventScroll: true })
      reader?.scrollTo(0, place.current)
    })
  }
  return (
    <section className="note">
      <h2 className="mb-2 font-semibold text-sm">{t('Your note')}</h2>
      {article.isNoteJoined && (
        <p className="hint mb-3">
          {t(
            'You wrote this note in more than one place, such as on two devices. All of it is here, the earliest text first.',
          )}
        </p>
      )}
      {open ? (
        <div className="grid gap-2">
          <textarea
            ref={box}
            className="input"
            aria-label={t('Your note')}
            dir="auto"
            placeholder={t('Markdown works here')}
            value={text}
            onChange={(event) => {
              if (draft === undefined) setBase(article.noteText)
              setDraft(event.target.value)
            }}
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
          <AiText text={withLines(article.noteText)} />
          <Button small className="mt-3" onClick={() => noteEditor.set(article.id)}>
            {t('Edit the note')}
          </Button>
        </>
      )}
    </section>
  )
}

/** In reach wherever someone is in the text. The switch above it does the same. */
function Compare({ id, isReady }: { id: string; isReady: boolean }) {
  const isOn = useIsComparing(id)
  return (
    <IconButton
      label={t('Compare with the original')}
      shortcut="c"
      data-compare
      aria-pressed={isOn}
      disabled={!isReady}
      onClick={() => void compare(id, !isOn)}
    >
      <TextQuote className="size-[1.1rem]" />
    </IconButton>
  )
}

function Toolbar({ article, list, alone }: { article?: Article; list: Route; alone?: boolean }) {
  const actions = useArticleActions()
  const { data: settings } = useData('settings.get')
  const textSize = useTextSize()
  const plugins = usePlugins()
  const client = useClient()
  const discussion = article && discussionOf(article)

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
          {(article.change?.content || article.translateInto) && (
            <Compare id={article.id} isReady={Boolean(article.change?.content)} />
          )}
          <Button
            look="quiet"
            // On a phone only the sign is seen. "Remove the bookmark" would be heard as if that was switched on.
            aria-label={t(article.bookmarked ? 'Bookmarked' : 'Bookmark')}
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
            shortcut="."
            trigger={<Ellipsis className="size-5" />}
            items={[
              textSize,
              'line',
              !article.mail &&
                !discussion?.isItself && {
                  label: t('Open the website'),
                  icon: <ExternalLink />,
                  disabled: !article.url,
                  run: () => actions.openOriginal(article),
                },
              discussion && {
                label: discussion.label,
                icon: <MessagesSquare />,
                run: () => openPage(discussion.url),
              },
              wholeText(client, article),
              canListen() && {
                label: t('Read aloud'),
                icon: <Volume2 />,
                run: () => void readAloud(client, article),
              },
              {
                label: t('Mark as unread'),
                icon: <Mail />,
                run: () => {
                  void actions.readStory(article, false)
                  goBack(list)
                },
              },
              {
                label: t(article.noteText ? 'Edit the note' : 'Write a note'),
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
              !article.mail && {
                label: t('Copy the link'),
                icon: <Link />,
                disabled: !article.url,
                run: () => void actions.copyLink(article),
              },
              canShare() &&
                !article.mail && {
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

/** What the menu offers for the whole text. An email has all of it. */
const wholeText = (client: Client, article: Article) =>
  !article.mail &&
  (article.full
    ? {
        label: t('Look for a newer version'),
        icon: <RefreshCw />,
        run: () => void lookForEdits(client, article),
      }
    : {
        label: t('Load the whole article'),
        icon: <FileText />,
        disabled: !article.url,
        run: () => void askForWhole(client, article.id),
      })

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
