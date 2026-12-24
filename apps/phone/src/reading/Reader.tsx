import { useReadOnOpen, useWholeArticle } from '@flugpost/app/article'
import { compareQuestion, openChat } from '@flugpost/app/chat'
import { queries, useClient, useData, useRun } from '@flugpost/app/data'
import { play } from '@flugpost/app/feedback'
import { longTime, plural, t } from '@flugpost/app/language'
import { type RuleKind, ruleAbout } from '@flugpost/app/rules'
import { neighborOf, rememberPlace, shown } from '@flugpost/app/shown'
import { listenToArticle } from '@flugpost/app/speech'
import { store } from '@flugpost/app/store'
import type { Article } from '@flugpost/core'
import { useMainThreadRef } from '@lynx-js/react'
import type { MainThread } from '@lynx-js/types'
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  Bookmark,
  ChevronDown,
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
import { type ComponentType, useEffect, useRef, useState } from 'react'
import { around } from '../look.ts'
import { goBack, navigate, type Route } from '../router.ts'
import { useTheme } from '../themes/index.ts'
import {
  Below,
  Button,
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

export function Reader({ route }: { route: Route }) {
  const id = route.article ?? ''
  const { data: article, error, isPending, refetch } = useData('articles.get', { id })
  const { insets } = around.use()
  const progress = useMainThreadRef<MainThread.Element>(null)
  useReadOnOpen(id)
  useEffect(() => {
    rememberPlace({ view: route.view, id: route.id }, id)
  }, [route.view, route.id, id])
  useTracking(id)
  usePrefetchNext(id)

  function onScroll(event: Scrolled) {
    'main thread'
    const { scrollTop, scrollHeight } = event.detail
    const room = scrollHeight - (SystemInfo.pixelHeight / SystemInfo.pixelRatio - 90)
    const part = room > 0 ? Math.min(1, Math.max(0, scrollTop / room)) : 0
    progress.current?.setStyleProperties({ width: `${part * 100}%` })
  }

  return (
    <view className="flex h-full flex-col bg-panel">
      <view style={{ paddingTop: `${insets.top}px` }}>
        <Toolbar article={article} />
      </view>
      <view className="bg-line" style={{ height: '2px' }}>
        <view
          main-thread:ref={progress}
          className="bg-accent"
          style={{ height: '2px', width: '0%' }}
        />
      </view>
      {isPending ? (
        <Loading />
      ) : error ? (
        <Problem error={error} retry={() => void refetch()} />
      ) : article ? (
        <scroll-view
          className="min-h-0 flex-1"
          scroll-orientation="vertical"
          main-thread:bindscroll={onScroll}
        >
          <Body article={article} list={{ view: route.view, id: route.id }} />
        </scroll-view>
      ) : null}
    </view>
  )
}

function Body({ article, list }: { article: Article; list: Route }) {
  const actions = useArticleActions()
  const files = useFiles({ articleId: article.id })
  const { Hero } = useTheme()
  const { data: settings } = useData('settings.get')
  const busy = rewriting.use() === article.id
  const minutes = Math.max(1, Math.round(article.words / 220))
  const whole = useWholeArticle(article)

  const facts = [
    longTime(article.publishedAt),
    article.words > 0 && t('{n} min', { n: minutes }),
    article.author,
  ].filter(Boolean)

  return (
    <view className="flex flex-col">
      {article.imageUrl ? <Hero article={article} /> : null}
      <view className="flex flex-col px-5 pt-5">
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
            <ArticleText article={article} skipImage={article.imageUrl} />
          )}
        </view>
        {whole.loading ? (
          <view className="mt-6 flex flex-row items-center gap-3">
            <Spinner />
            <text className="text-base text-muted">{t('Loading the whole article')}</text>
          </view>
        ) : whole.isTeaser && !whole.isRefused ? (
          <view className="mt-7 flex flex-col gap-3">
            <Button look="solid" onTap={() => void whole.load()}>
              {t('Load the whole article')}
            </Button>
          </view>
        ) : null}
        <Note article={article} />
        <view className="mt-9 flex flex-col gap-3 border-line border-t pt-5">
          <Next id={article.id} list={list} />
          {settings?.markdown.vault ? (
            <Button
              icon={NotebookPen}
              onTap={() => void files.openInObsidian(settings.markdown.vault)}
            >
              {t('Open in Obsidian')}
            </Button>
          ) : null}
          {article.url ? (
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

function Next({ id, list }: { id: string; list: Route }) {
  shown.use()
  const next = neighbor(id, 1)
  if (!next) return null
  return (
    <Button
      look="solid"
      icon={ArrowRight}
      onTap={() => navigate({ ...list, article: next }, { replace: true })}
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
          <text className="text-base text-ink leading-normal">{article.noteText}</text>
        </Tap>
      )}
    </view>
  )
}

function Toolbar({ article }: { article: Article | undefined }) {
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
          run: () => void actions.loadFull(article),
        },
      {
        label: t('Read aloud'),
        icon: Volume2,
        run: () => listenToArticle(article),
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

  return (
    <view className="flex flex-row items-center px-1.5" style={{ height: '54px' }}>
      <IconButton icon={ArrowLeft} label={t('Back')} onTap={goBack} />
      <view className="flex-1" />
      {article ? (
        <>
          <IconButton
            icon={Bookmark}
            color={article.bookmarked ? 'accent' : 'ink'}
            filled={article.bookmarked}
            label={article.bookmarked ? t('Remove the bookmark') : t('Bookmark')}
            onTap={() => void actions.bookmark(article.id, !article.bookmarked)}
          />
          <IconButton
            icon={MessageCircle}
            label={t('Ask the assistant')}
            onTap={() => openChat({ articleId: article.id })}
          />
          {busy === article.id ? (
            <view className="flex h-11 w-11 items-center justify-center">
              <Spinner color="ai" />
            </view>
          ) : (
            <IconButton icon={WandSparkles} label={t('Rewrite with AI')} onTap={openRewrite} />
          )}
          <IconButton icon={Ellipsis} label={t('More')} onTap={openMore} />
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
