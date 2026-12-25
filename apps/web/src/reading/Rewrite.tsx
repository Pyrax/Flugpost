import { queries, useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { inVersion, preferOriginal, showVersion } from '@flugpost/app/original'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import type { Article, Input } from '@flugpost/core'
import { excerpt } from '@flugpost/core/content/text'
import { WandSparkles } from 'lucide-react'
import { leadTo, navigate, readRoute } from '../app/router.ts'
import { say } from '../app/wait.ts'
import { Spinner } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { hideEdits } from './Change.tsx'
import { isPrivate, useOpenUp } from './Email.tsx'

/** The articles that AI is rewriting right now, each with what was asked for last. */
const rewriting = store<ReadonlyMap<string, object>>(new Map())
const remember = (id: string, wish?: object) =>
  rewriting.set((now) => {
    const all = new Map(now)
    if (wish) all.set(id, wish)
    else all.delete(id)
    return all
  })

function tellAbout(article: Article): void {
  const title = excerpt(inVersion(article, false).title, 60)
  const text = t('Rewritten by AI: {title}', { title })
  // The new text takes the place of the old one, which only those notice who see it.
  if (readRoute().article === article.id) say(text)
  else {
    const run = () => leadTo({ ...readRoute(), article: article.id })
    toast(text, { action: { label: t('Open'), run } })
  }
}

/** Lets AI write a version of an article, and shows it. */
export function useRewrite(article: Article) {
  const { id } = article
  const run = useRun()
  const { data: settings } = useData('settings.get')
  const { data: ai } = useData('ai.state')
  const isBusy = rewriting.use().has(id)
  const rewrite = async (style: Input<'articles.rewrite'>['style']) => {
    if (!ai?.ready.texts) return navigate({ view: 'settings', id: 'ai' })
    const wish = {}
    remember(id, wish)
    const language = style === 'translate' ? settings?.ai.language || 'English' : undefined
    const done = await run(
      'articles.rewrite',
      { id, style, language },
      t('The AI is writing its version'),
    )
    // Something else was asked for in the meantime, or nothing any more.
    if (rewriting.get().get(id) !== wish) return
    remember(id)
    if (done) {
      queries.setQueryData(['articles.get', { id }], done)
      showVersion(done, false)
      preferOriginal(id, false)
      hideEdits(id)
      tellAbout(done)
      // Whoever was far down in the article would be at the end of the shorter one.
      if (readRoute().article === id && style !== 'translate')
        requestAnimationFrame(() =>
          document.querySelector('.versions')?.scrollIntoView({ block: 'nearest' }),
        )
    }
  }
  const stop = () => {
    remember(id)
    void run('articles.stopRewrite', { id })
  }
  return { rewrite, stop, isBusy }
}

export function Rewrite({ article }: { article: Article }) {
  const openUp = useOpenUp(article)
  const { data: settings } = useData('settings.get')
  const { data: ai } = useData('ai.state')
  const { rewrite, stop, isBusy } = useRewrite(article)
  const trigger = isBusy ? <Spinner /> : <WandSparkles className="size-[1.15rem]" />
  if (isPrivate(article))
    return (
      <Menu
        label={t('Rewrite with AI')}
        shortcut="w"
        trigger={trigger}
        items={[
          { heading: t('This email is private. No AI has read it.') },
          {
            label: t('Allow AI for {name}', { name: article.feedTitle }),
            run: () => void openUp(),
          },
        ]}
      />
    )
  return (
    <Menu
      label={t('Rewrite with AI')}
      shortcut="w"
      trigger={trigger}
      items={[
        {
          heading: isBusy
            ? t('The AI is writing its version')
            : ai?.ready.texts
              ? t('Rewrite with AI. The original stays.')
              : t('This needs an AI'),
        },
        isBusy && { label: t('Stop'), run: stop },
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
