import { queries, useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { inVersion, preferOriginal, showVersion } from '@flugpost/app/original'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import type { Article, Input } from '@flugpost/core'
import { excerpt } from '@flugpost/core/content/text'
import { WandSparkles } from 'lucide-react'
import { closeLayers, navigate, readRoute } from '../app/router.ts'
import { Spinner } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { hideEdits } from './Change.tsx'
import { isPrivate, useOpenUp } from './Email.tsx'

/** The article whose rewrite is being written right now. */
const rewriting = store<string | undefined>(undefined)

/** For whoever reads something else by now. */
function tellAbout(article: Article): void {
  const title = excerpt(inVersion(article, false).title, 60)
  const run = () => {
    closeLayers()
    navigate({ ...readRoute(), article: article.id })
  }
  toast(t('Rewritten by AI: {title}', { title }), { action: { label: t('Open'), run } })
}

/** Lets AI write a version of an article, and shows it. */
export function useRewrite(article: Article) {
  const { id } = article
  const run = useRun()
  const { data: settings } = useData('settings.get')
  const { data: ai } = useData('ai.state')
  const isBusy = rewriting.use() === id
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
      showVersion(done, false)
      preferOriginal(id, false)
      hideEdits(id)
      if (readRoute().article !== id) tellAbout(done)
      // Whoever was far down in the article would be at the end of the shorter one.
      else if (style !== 'translate')
        requestAnimationFrame(() =>
          document.querySelector('.versions')?.scrollIntoView({ block: 'nearest' }),
        )
    }
    rewriting.set((now) => (now === id ? undefined : now))
  }
  return { rewrite, isBusy }
}

export function Rewrite({ article }: { article: Article }) {
  const openUp = useOpenUp(article)
  const { data: settings } = useData('settings.get')
  const { data: ai } = useData('ai.state')
  const { rewrite, isBusy } = useRewrite(article)
  const trigger = isBusy ? <Spinner /> : <WandSparkles className="size-[1.15rem]" />
  if (isPrivate(article))
    return (
      <Menu
        label={t('Rewrite with AI')}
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
      trigger={trigger}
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
