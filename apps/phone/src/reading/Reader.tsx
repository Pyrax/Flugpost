import {
  loadWhole,
  readAloud,
  useParts,
  useReadOnOpen,
  useWholeArticle,
} from '@flugpost/app/article'
import { compareQuestion, openChat } from '@flugpost/app/chat'
import { queries, useClient, useData, useRun } from '@flugpost/app/data'
import { play } from '@flugpost/app/feedback'
import { longTime, plural, t } from '@flugpost/app/language'
import { type RuleKind, ruleAbout } from '@flugpost/app/rules'
import { neighborOf, rememberPlace, shown } from '@flugpost/app/shown'
import { store } from '@flugpost/app/store'
import type { Article } from '@flugpost/core'
import { runOnBackground, useMainThreadRef } from '@lynx-js/react'
import type { MainThread } from '@lynx-js/types'
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  Bookmark,
  ChevronDown,
  ChevronsUp,
  ChevronUp,
  Copy,
  Ellipsis,
  ExternalLink,
  EyeOff,
  FileDown,
  FileText,
  MailOpen,
  MessageCircle,
  NotebookPen,
  Send,
  Share2,
  Sparkles,
  Volume2,
  WandSparkles,
} from 'lucide'
import { type ComponentType, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { around } from '../look.ts'
import {
  arrived,
  goBack,
  hasLeft,
  type Leaving,
  navigate,
  type Place,
  type Route,
} from '../router.ts'
import { useTheme } from '../themes/index.ts'
import {
  arriving,
  type Flight,
  FlightContext,
  type Phase,
  times,
  useFlight,
} from '../ui/flight.tsx'
import {
  Below,
  Button,
  cx,
  Field,
  Icon,
  IconButton,
  Loading,
  Problem,
  type Scrolled,
  Spinner,
  Tap,
} from '../ui/index.tsx'
import { type Item, openSheet } from '../ui/sheet.tsx'
import { useArticleActions } from './actions.ts'
import { ArticleText, TitleChange } from './Change.tsx'
import { AiText, Content } from './Content.tsx'
import { useFiles } from './files.ts'
import { useSendTo } from './SendTo.tsx'

export type Hero = ComponentType<{ article: Article }>

/** The article whose rewrite is being written right now. */
const rewriting = store<string | undefined>(undefined)
/** The article whose note is open for writing. */
const editing = store<string | undefined>(undefined)

/** Articles before and after this one, in the list it was opened from. */
const neighbor = (id: string, step: 1 | -1) =>
  neighborOf(
    id,
    step,
    (article) => queries.getQueryData<Article>(['articles.get', { id: article }])?.publishedAt,
  )

/** The article is at the top of the screen with a picture that reaches below the bar of Android. */
export const onPicture = store(false)

const barHeight = 56

export function Reader({ place, leaving }: { place: Place; leaving: Leaving | undefined }) {
  const id = place.article ?? ''
  const { key } = place
  const { data: article, error, isPending, refetch } = useData('articles.get', { id })
  const { insets, still } = around.use()
  const { isOnPicture = false } = useTheme()
  const [isThere, setIsThere] = useState(still)
  const phase: Phase = leaving && !still ? 'after' : isThere ? 'here' : 'before'
  useReadOnOpen(id)
  useEffect(() => {
    rememberPlace({ view: place.view, id: place.id }, id)
  }, [place.view, place.id, id])
  useTracking(id)
  usePrefetchNext(id)

  const ready = useCallback(() => setIsThere(true), [])
  // The way into the article begins with its photo. One that was on the screen below is there soon, but nobody waits
  // for one that has yet to come from the internet.
  const hasPhoto = Boolean(article?.imageUrl)
  const patience = !hasPhoto ? 40 : place.from?.photo || place.from?.ship ? 600 : 250
  const [isLaidOut, setIsLaidOut] = useState(false)
  useEffect(() => {
    if (!isLaidOut) return
    const timer = setTimeout(ready, patience)
    return () => clearTimeout(timer)
  }, [isLaidOut, patience, ready])

  const isWide = isOnPicture && hasPhoto
  const [isPast, setIsPast] = useState(false)
  const isBarClear = isWide && !isPast
  const isTop = !leaving
  useEffect(() => {
    if (!isTop) return
    onPicture.set(isBarClear)
    return () => onPicture.set(false)
  }, [isTop, isBarClear])

  const flight: Flight = {
    key,
    phase,
    from: place.from,
    hero: leaving?.hero,
    to: leaving?.to,
    ready,
  }
  const progress = useMainThreadRef<MainThread.Element>(null)
  return (
    <FlightContext value={flight}>
      <view className="relative h-full" user-interaction-enabled={!leaving}>
        <view
          className="absolute inset-0 bg-panel"
          style={arriving(phase, 'ground')}
          bindlayoutchange={() => setIsLaidOut(true)}
          bindtransitionend={() => {
            if (phase === 'here') arrived.set(key)
            // The photo needs a little longer for its way back than the ground.
            else if (phase === 'after')
              setTimeout(() => leaving && hasLeft(leaving), times.back - 160)
          }}
        />
        {article ? (
          <Page
            article={article}
            list={{ view: place.view, id: place.id }}
            above={isWide ? 0 : insets.top + barHeight}
            progress={progress}
            onPast={isWide ? setIsPast : undefined}
          />
        ) : (
          <view className="absolute inset-0" style={{ paddingTop: `${insets.top + barHeight}px` }}>
            {isPending ? <Loading /> : <Problem error={error} retry={() => void refetch()} />}
          </view>
        )}
        <view className="absolute top-0 right-0 left-0" style={arriving(phase, 'ground')}>
          <view
            className="absolute inset-0 bg-panel transition-opacity"
            style={{ opacity: isBarClear ? 0 : 1 }}
          />
          <view style={{ paddingTop: `${insets.top}px` }}>
            <Toolbar article={article} onPicture={isBarClear} />
          </view>
          <view
            className={cx('transition-opacity', !isBarClear && 'bg-line')}
            style={{ height: '2px' }}
          >
            <view
              main-thread:ref={progress}
              className="bg-accent"
              style={{ height: '2px', width: '0%' }}
            />
          </view>
        </view>
      </view>
    </FlightContext>
  )
}

/** How far to pull beyond the end of a teaser until letting go loads the whole article. */
const enough = 96

/** The page that scrolls. Below a teaser, pulling further up opens the rest of the article. */
function Page({
  article,
  list,
  above,
  progress,
  onPast,
}: {
  article: Article
  list: Route
  /** Room for the bar at the top. */
  above: number
  progress: { current: MainThread.Element | null }
  /** Tells when the picture has left the screen, and when it is back. */
  onPast?: (isPast: boolean) => void
}) {
  const whole = useWholeArticle(article)
  const { state, load } = whole
  const canPull = state === 'offered' || state === 'refused'
  const [isEnough, setIsEnough] = useState(false)
  const page = useMainThreadRef<MainThread.Element>(null)
  const fill = useMainThreadRef<MainThread.Element>(null)
  const size = useMainThreadRef({ top: 0, height: 0 })
  const past = useMainThreadRef(false)
  /** Where the pull began, and how long it is. */
  const pull = useMainThreadRef({ from: -1, by: 0 })
  const hasTop = Boolean(onPast)
  const tellPast = (isPast: boolean) => onPast?.(isPast)
  const letGo = () => {
    setIsEnough(false)
    pulled.set(true)
    return load()
  }

  function onScroll(event: Scrolled) {
    'main thread'
    const { scrollTop, scrollHeight } = event.detail
    size.current = { top: scrollTop, height: scrollHeight }
    const view = SystemInfo.pixelHeight / SystemInfo.pixelRatio
    const room = scrollHeight - view
    const part = room > 0 ? Math.min(1, Math.max(0, scrollTop / room)) : 0
    progress.current?.setStyleProperties({ width: `${part * 100}%` })
    const isPast = scrollTop > view * 0.2
    if (hasTop && isPast !== past.current) {
      past.current = isPast
      runOnBackground(tellPast)(isPast)
    }
  }
  function onSize(event: { detail: { scrollHeight: number } }) {
    'main thread'
    size.current = { top: size.current.top, height: event.detail.scrollHeight }
  }
  function onStart(event: MainThread.TouchEvent) {
    'main thread'
    const view = SystemInfo.pixelHeight / SystemInfo.pixelRatio
    const isEnd = size.current.top + view >= size.current.height - 6
    pull.current = { from: isEnd ? event.detail.y : -1, by: 0 }
  }
  function onMove(event: MainThread.TouchEvent) {
    'main thread'
    if (!canPull) return
    const { y } = event.detail
    const { from, by: before } = pull.current
    if (from < 0) {
      const view = SystemInfo.pixelHeight / SystemInfo.pixelRatio
      if (size.current.top + view >= size.current.height - 6) pull.current = { from: y, by: 0 }
      return
    }
    const by = Math.max(0, from - y)
    if (by === 0 && before === 0) return
    pull.current = { from, by }
    // The page follows more and more slowly.
    page.current?.setStyleProperties({
      transition: 'none',
      transform: `translateY(${-0.5 * Math.min(by, enough) - 0.15 * Math.max(0, by - enough)}px)`,
    })
    fill.current?.setStyleProperties({ width: `${Math.min(1, by / enough) * 100}%` })
    if (by >= enough !== before >= enough) runOnBackground(setIsEnough)(by >= enough)
  }
  function onEnd() {
    'main thread'
    const { by } = pull.current
    pull.current = { from: -1, by: 0 }
    if (by === 0) return
    page.current?.setStyleProperties({
      transition: 'transform 220ms ease-out',
      transform: 'translateY(0px)',
    })
    fill.current?.setStyleProperties({ width: '0%' })
    if (by >= enough) runOnBackground(letGo)()
  }

  return (
    <scroll-view
      className="absolute inset-0"
      scroll-orientation="vertical"
      main-thread:bindscroll={onScroll}
      main-thread:bindcontentsizechanged={onSize}
      main-thread:bindtouchstart={onStart}
      main-thread:bindtouchmove={onMove}
      main-thread:bindtouchend={onEnd}
      main-thread:bindtouchcancel={onEnd}
    >
      <view main-thread:ref={page} style={{ paddingTop: `${above}px` }}>
        <Body
          article={article}
          list={list}
          whole={{ ...whole, load: letGo }}
          fill={fill}
          isEnough={isEnough}
        />
      </view>
    </scroll-view>
  )
}

/** Whoever has pulled up once needs no hint anymore. */
const pulled = store(false, 'pulled')

type WholeArticle = ReturnType<typeof useWholeArticle>

function Body({
  article,
  list,
  whole,
  fill,
  isEnough,
}: {
  article: Article
  list: Route
  whole: WholeArticle
  fill: { current: MainThread.Element | null }
  isEnough: boolean
}) {
  const actions = useArticleActions()
  const files = useFiles({ articleId: article.id })
  const { Hero } = useTheme()
  const { phase } = useFlight()
  const { data: settings } = useData('settings.get')
  const busy = rewriting.use() === article.id
  // The line with the facts keeps its length, also when the whole article arrives later.
  const [minutes] = useState(article.minutes)
  const isWhole = whole.state === 'here'
  shown.use()
  const next = neighbor(article.id, 1)
  const hasLink = Boolean(article.url) && whole.state !== 'refused'
  const hasEnd = Boolean(next || hasLink || settings?.markdown.vault)

  const facts = [
    longTime(article.publishedAt),
    minutes && t('{n} min', { n: minutes }),
    article.author,
  ].filter(Boolean)

  return (
    <view className="flex flex-col">
      {article.imageUrl ? <Hero article={article} /> : null}
      <view className="flex flex-col px-5 pt-5" style={arriving(phase, 'text')}>
        <text
          className="font-head text-3xl text-ink leading-head tracking-head"
          accessibility-traits="header"
          text-selection={true}
          flatten={false}
        >
          {article.title || t('Untitled')}
        </text>
        <view className="mt-3 flex flex-row flex-wrap items-center">
          <Tap role="link" onTap={() => navigate({ view: 'feed', id: article.feedId })}>
            <text className="font-strong text-ink text-sm leading-snug">{`${article.feedTitle}\u00A0\u00A0 `}</text>
          </Tap>
          <text className="text-muted text-sm leading-snug">{facts.join('\u00A0\u00A0 ')}</text>
        </view>
        {article.change ? <TitleChange article={article} change={article.change} /> : null}
        <Others article={article} list={list} />
        <view className="mt-6">
          {busy ? (
            <view className="flex flex-row items-center gap-3 py-8">
              <Spinner color="ai" />
              <text className="text-ai text-base">{t('The AI is writing its version')}</text>
            </view>
          ) : (
            <ArticleText article={article}>
              <Text article={article} whole={whole} fill={fill} isEnough={isEnough} />
            </ArticleText>
          )}
        </view>
        <Note article={article} />
        <view className="mt-9 bg-line" style={{ height: hasEnd ? '1px' : '0px' }} />
        <view className="flex flex-col gap-3 pt-5">
          <Next id={next} list={list} look={isWhole ? 'solid' : 'line'} />
          {settings?.markdown.vault ? (
            <Button
              icon={NotebookPen}
              onTap={() => void files.openInObsidian(settings.markdown.vault)}
            >
              {t('Open in Obsidian')}
            </Button>
          ) : null}
          {hasLink ? (
            <Button icon={ExternalLink} onTap={() => actions.openOriginal(article)}>
              {t('Read on the website')}
            </Button>
          ) : null}
        </view>
      </view>
      <Below />
    </view>
  )
}

/** This many blocks fill the screen. The others follow when the article has arrived. */
const first = 6

/** What the feed sent stays at the top. The whole article follows below it, on demand or when it is there already. */
function Text({
  article,
  whole,
  fill,
  isEnough,
}: {
  article: Article
  whole: WholeArticle
  fill: { current: MainThread.Element | null }
  isEnough: boolean
}) {
  const { start, rest, goesOn } = useParts(article)
  const { phase } = useFlight()
  const hasArrived = useLater(phase === 'here', times.photo)
  const [wasWhole] = useState(whole.state === 'here')
  const top = useMemo(() => start.slice(0, first), [start])
  const others = useMemo(
    () => [...start.slice(first), ...(goesOn ? rest : [])],
    [start, rest, goesOn],
  )
  return (
    <view className="flex flex-col gap-4">
      <Content nodes={top} />
      {hasArrived && others.length > 0 ? (
        <view className={wasWhole ? undefined : 'appear'}>
          <Content nodes={others} />
        </view>
      ) : null}
      {hasArrived && !goesOn && rest.length > 0 ? (
        <view className={cx('flex flex-col gap-5', !wasWhole && 'appear')}>
          <view className="mt-2 flex flex-row items-center gap-3">
            <view className="flex-1 bg-line" style={{ height: '1px' }} />
            <text className="text-muted text-xs">
              {[t('The whole article'), article.minutes && t('{n} min', { n: article.minutes })]
                .filter(Boolean)
                .join('\u00A0\u00A0 ')}
            </text>
            <view className="flex-1 bg-line" style={{ height: '1px' }} />
          </view>
          <Content nodes={rest} />
        </view>
      ) : null}
      {whole.state === 'here' ? null : (
        <More article={article} whole={whole} fill={fill} isEnough={isEnough} />
      )}
    </view>
  )
}

/** Turns true some time after its value did. */
function useLater(value: boolean, ms: number): boolean {
  const [later, setLater] = useState(false)
  useEffect(() => {
    if (!value) return
    const timer = setTimeout(() => setLater(true), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return later
}

/** The way from the teaser to the whole article: tap the button, or pull the page up. */
function More({
  article,
  whole: { state, reason, load },
  fill,
  isEnough,
}: {
  article: Article
  whole: WholeArticle
  fill: { current: MainThread.Element | null }
  isEnough: boolean
}) {
  const actions = useArticleActions()
  const knowsPull = pulled.use()
  const isLoading = state === 'loading'
  if (state === 'refused')
    return (
      <view className="mt-3 flex flex-col gap-3">
        <text className="text-base text-muted leading-snug">{reason ?? ''}</text>
        <Button look="solid" icon={ExternalLink} onTap={() => actions.openOriginal(article)}>
          {t('Read on the website')}
        </Button>
        <Button onTap={() => void load()}>{t('Try again')}</Button>
      </view>
    )
  return (
    <view className="mt-3 flex flex-col gap-2">
      <Tap
        onTap={() => void load()}
        disabled={isLoading}
        className="relative flex h-12 flex-row items-center justify-center gap-2 overflow-hidden rounded-ui bg-accent"
      >
        <view
          main-thread:ref={fill}
          className="absolute top-0 bottom-0 left-0 bg-on-accent"
          style={{ width: '0%', opacity: 0.22 }}
        />
        {isLoading ? (
          <Spinner color="onAccent" size={16} />
        ) : (
          <Icon icon={ChevronsUp} color="onAccent" size={18} />
        )}
        <text className="font-strong text-base text-on-accent">
          {isLoading
            ? t('Loading the whole article')
            : isEnough
              ? t('Let go to read on')
              : t('Read the whole article')}
        </text>
      </Tap>
      {knowsPull ? null : <text className="text-center text-muted text-xs">{t('Or pull up')}</text>}
    </view>
  )
}

function Next({ id, list, look }: { id: string | undefined; list: Route; look: 'solid' | 'line' }) {
  if (!id) return null
  return (
    <Button
      look={look}
      icon={ArrowRight}
      onTap={() => navigate({ ...list, article: id }, { replace: true })}
    >
      {t('Next article')}
    </Button>
  )
}

/** The same story in other outlets, each with its own title. */
function Others({ article, list }: { article: Article; list: Route }) {
  const [open, setOpen] = useState(false)
  const { data: feeds } = useData('feeds.list')
  const { data: ai } = useData('ai.state')
  if (article.others.length === 0) return null
  const names = new Map(feeds?.feeds.map(({ id, title }) => [id, title]))
  return (
    <view className="mt-4 flex flex-col rounded-ui border border-line">
      <Tap onTap={() => setOpen(!open)} className="flex flex-row items-center gap-3 px-4 py-3">
        <text className="min-w-0 flex-1 font-strong text-ink text-sm">
          {plural(article.others.length, 'Also in {n} other article', 'Also in {n} other articles')}
        </text>
        <Icon icon={open ? ChevronUp : ChevronDown} color="muted" size={18} />
      </Tap>
      {open ? (
        <view className="flex flex-col px-4 pb-3">
          {article.others.map((other) => (
            <Tap
              key={other.id}
              role="link"
              onTap={() => navigate({ ...list, article: other.id })}
              className="flex flex-col gap-0.5 border-line border-t py-2.5"
            >
              <text className="text-muted text-xs">{names.get(other.feedId) ?? ''}</text>
              <text className="text-base text-ink leading-snug">{other.title}</text>
            </Tap>
          ))}
          {ai?.ready.chat ? (
            <Button
              small
              icon={Sparkles}
              className="mt-1.5"
              onTap={() => openChat({ articleId: article.id, send: compareQuestion() })}
            >
              {t('Compare the opinions')}
            </Button>
          ) : null}
        </view>
      ) : null}
    </view>
  )
}

/** A note in Markdown. It is saved with the article, also into the Obsidian folder. */
function Note({ article }: { article: Article }) {
  const run = useRun()
  const open = editing.use() === article.id
  const [text, setText] = useState(article.noteText)
  const keep = async () => {
    if (text.trim() === article.noteText.trim()) return
    if ((await run('articles.note', { id: article.id, text })) !== false) play('save')
  }
  const latest = useRef(keep)
  latest.current = keep
  // Going on to another article must not lose what was written.
  useEffect(() => {
    if (!open) return
    return () => {
      void latest.current()
      if (editing.get() === article.id) editing.set(undefined)
    }
  }, [open, article.id])
  if (!open && !article.noteText) return null
  return (
    <view className="mt-8 flex flex-col gap-2.5 border-accent border-l-2 pl-4">
      {open ? (
        <>
          <Field
            label={t('Your note')}
            placeholder={t('Markdown works here')}
            value={text}
            onChange={setText}
            lines={5}
            autoFocus
          />
          <Button look="solid" small onTap={() => editing.set(undefined)}>
            {t('Save the note')}
          </Button>
        </>
      ) : (
        <Tap
          onTap={() => {
            setText(article.noteText)
            editing.set(article.id)
          }}
          className="flex flex-col gap-1.5"
        >
          <text className="font-strong text-muted text-xs">{t('Your note')}</text>
          <AiText text={article.noteText} />
        </Tap>
      )}
    </view>
  )
}

function Toolbar({
  article,
  onPicture,
}: {
  article: Article | undefined
  /** The signs then need a ground of their own. */
  onPicture: boolean
}) {
  const client = useClient()
  const actions = useArticleActions()
  const files = useFiles({ articleId: article?.id })
  const { data: settings } = useData('settings.get')
  const { data: ai } = useData('ai.state')
  const busy = rewriting.use()
  const sendTo = useSendTo()

  const rewrite = async (style: 'translate' | 'shorten' | 'simplify' | 'points') => {
    if (!article) return
    rewriting.set(article.id)
    await actions.rewrite(
      article.id,
      style,
      style === 'translate' ? settings?.ai.language || 'English' : undefined,
    )
    rewriting.set(undefined)
  }

  const openRewrite = () => {
    if (!article) return
    openSheet({
      title: t('Rewrite with AI'),
      items: ai?.ready.texts
        ? [
            { heading: t('The original stays, and you can compare both.') },
            { label: t('Main points'), run: () => void rewrite('points') },
            { label: t('Shorter'), run: () => void rewrite('shorten') },
            { label: t('Simpler words'), run: () => void rewrite('simplify') },
            {
              label: t('In {language}', { language: settings?.ai.language || t('English') }),
              run: () => void rewrite('translate'),
            },
          ]
        : [
            { heading: t('This needs an AI. Many are free, or run on your own computer.') },
            {
              label: t('Connect an AI'),
              icon: Sparkles,
              run: () => navigate({ view: 'settings', id: 'ai' }),
            },
          ],
    })
  }

  const openMore = () => {
    if (!article) return
    const { url } = article
    const startRule = (kind: RuleKind) => {
      ruleAbout.set({ kind, article })
      navigate({ view: 'settings', id: `rule ${kind}` })
    }
    const items: (Item | false)[] = [
      {
        label: article.read ? t('Mark as unread') : t('Mark as read'),
        icon: MailOpen,
        run: () => void actions.readStory(article, !article.read),
      },
      {
        label: article.noteText ? t('Edit the note') : t('Write a note'),
        icon: NotebookPen,
        run: () => editing.set(article.id),
      },
      Boolean(url) &&
        !article.full && {
          label: t('Load the whole article'),
          icon: FileText,
          run: () => void loadWhole(client, article.id),
        },
      {
        label: t('Read aloud'),
        icon: Volume2,
        run: () => void readAloud(client, article),
      },
      'line',
      { label: t('Send to'), icon: Send, run: () => void sendTo(article.id) },
      { label: t('Mute a topic'), icon: EyeOff, run: () => startRule('mute') },
      { label: t('Alert for a topic'), icon: BellRing, run: () => startRule('alert') },
      Boolean(url) && { label: t('Share'), icon: Share2, run: () => actions.share(article) },
      Boolean(url) && {
        label: t('Copy the link'),
        icon: Copy,
        run: () => actions.copyLink(article),
      },
      Boolean(url) && {
        label: t('Open the website'),
        icon: ExternalLink,
        run: () => actions.openOriginal(article),
      },
      'line',
      {
        label: t('Copy as Markdown'),
        icon: FileText,
        run: () => void files.copy(),
      },
      {
        label: t('Save as Markdown file'),
        icon: FileDown,
        run: () => void files.save(),
      },
      Boolean(settings?.markdown.vault || settings?.markdown.folder) && {
        label: t('Open in Obsidian'),
        icon: NotebookPen,
        run: () => void files.openInObsidian(settings?.markdown.vault ?? ''),
      },
    ]
    openSheet({ items: items.filter((item) => item !== false) })
  }

  const ground = onPicture ? 'rounded-full bg-chip' : undefined
  return (
    <view
      className="flex flex-row items-center px-1.5"
      style={{ height: '54px', columnGap: onPicture ? '5px' : '0px' }}
    >
      <IconButton icon={ArrowLeft} label={t('Back')} onTap={goBack} className={ground} />
      <view className="flex-1" />
      {article ? (
        <>
          <IconButton
            icon={Bookmark}
            color={article.bookmarked ? 'accent' : 'ink'}
            filled={article.bookmarked}
            label={article.bookmarked ? t('Remove the bookmark') : t('Bookmark')}
            onTap={() => void actions.bookmark(article.id, !article.bookmarked)}
            className={ground}
          />
          <IconButton
            icon={MessageCircle}
            label={t('Ask the assistant')}
            onTap={() => openChat({ articleId: article.id })}
            className={ground}
          />
          {busy === article.id ? (
            <view className="flex h-11 w-11 items-center justify-center">
              <Spinner color="ai" />
            </view>
          ) : (
            <IconButton
              icon={WandSparkles}
              label={t('Rewrite with AI')}
              onTap={openRewrite}
              className={ground}
            />
          )}
          <IconButton icon={Ellipsis} label={t('More')} onTap={openMore} className={ground} />
        </>
      ) : null}
    </view>
  )
}

function useTracking(id: string) {
  const client = useClient()
  useEffect(() => {
    if (!id) return
    void client.call('articles.track', { id }).catch(() => {})
    const since = Date.now()
    return () => {
      // Someone who put the phone away did not read for hours.
      const seconds = Math.min((Date.now() - since) / 1000, 1200)
      if (seconds >= 3) void client.call('articles.track', { id, seconds }).catch(() => {})
    }
  }, [client, id])
}

function usePrefetchNext(id: string) {
  const client = useClient()
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = neighbor(id, 1)
      if (next)
        void queries.prefetchQuery({
          queryKey: ['articles.get', { id: next }],
          queryFn: () => client.call('articles.get', { id: next }),
        })
    }, 500)
    return () => clearTimeout(timer)
  }, [client, id])
}
