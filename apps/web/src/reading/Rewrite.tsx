import { queries, useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { preferOriginal, showVersion } from '@flugpost/app/original'
import { store } from '@flugpost/app/store'
import type { Article, Input } from '@flugpost/core'
import { WandSparkles } from 'lucide-react'
import { navigate, readRoute } from '../app/router.ts'
import { Spinner } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { hideEdits } from './Change.tsx'
import { isPrivate, useOpenUp } from './Email.tsx'

/** The article whose rewrite is being written right now. */
const rewriting = store<string | undefined>(undefined)

export function Rewrite({ article }: { article: Article }) {
  const { id } = article
  const run = useRun()
  const openUp = useOpenUp(article)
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
      showVersion(done, false)
      preferOriginal(id, false)
      hideEdits(id)
      // Whoever was far down in the article would be at the end of the shorter one.
      if (style !== 'translate' && readRoute().article === id)
        requestAnimationFrame(() =>
          document.querySelector('.versions')?.scrollIntoView({ block: 'nearest' }),
        )
    }
    rewriting.set((now) => (now === id ? undefined : now))
  }
  const trigger = busy === id ? <Spinner /> : <WandSparkles className="size-[1.15rem]" />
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
