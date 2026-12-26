import { messageOf } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import type { Client } from '@flugpost/core'
import { storageTrouble } from '@flugpost/core/db'
import { BookOpen, Newspaper } from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'
import { Button } from '../../ui/index.tsx'
import { Front } from '../../views/Front.tsx'
import { type Choice, choice, choose } from './choice.ts'
import { wipe } from './wipe.ts'

const starts: Record<Choice, () => Promise<Client>> = {
  demo: async () => (await import('../demo/index.ts')).startDemo(),
  own: async () => (await import('./index.ts')).startBrowser(),
}

/** The hosted page. It is the demo, or a Flugpost that needs no server and keeps everything in this browser. */
export function Here({
  Local,
}: {
  Local: ComponentType<{
    start: () => Promise<Client>
    Broken?: ComponentType<{ error: Error }>
  }>
}) {
  const chosen = choice.use()
  if (!chosen) return <FirstVisit />
  return <Local start={starts[chosen]} Broken={chosen === 'own' ? Broken : undefined} />
}

/** Nobody can help from outside, so there is always a way to go on from here. */
function Broken({ error }: { error: Error }) {
  const isDamaged = storageTrouble(error) === 'damaged'
  return (
    <Front>
      <div className="panel page-panel grid w-full max-w-xl gap-5">
        <h1 className="head text-4xl">
          {t(isDamaged ? 'Your data in this browser is damaged' : 'Flugpost could not start')}
        </h1>
        <p className="leading-relaxed">
          {isDamaged
            ? t(
                'It has to be deleted to begin anew. If you sync, your feeds, bookmarks and notes come back from your storage.',
              )
            : messageOf(error)}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button look="solid" onClick={() => location.reload()}>
            {t('Try again')}
          </Button>
          {isDamaged ? (
            <Button onClick={() => void wipe()}>{t('Delete it and begin anew')}</Button>
          ) : (
            <Button onClick={() => choose(undefined)}>{t('Back to the first page')}</Button>
          )}
        </div>
      </div>
    </Front>
  )
}

const Way = ({ title, about, children }: { title: string; about: string; children: ReactNode }) => (
  <section className="grid content-between justify-items-start gap-4 border-line border-t pt-5">
    <div>
      <h2 className="head text-xl">{title}</h2>
      <p className="mt-1.5 text-muted leading-relaxed">{about}</p>
    </div>
    {children}
  </section>
)

function FirstVisit() {
  return (
    <Front>
      <div className="panel page-panel grid w-full max-w-2xl gap-6">
        <div>
          <h1 className="head text-4xl">{t('Your news by airmail')}</h1>
          <p className="mt-2 text-muted leading-relaxed">
            {t(
              'Flugpost is a free feed reader. It needs no account, and nobody else sees what you read.',
            )}
          </p>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <Way
            title={t('Look around')}
            about={t('The whole app with invented news. Try everything, nothing can break.')}
          >
            <Button onClick={() => choose('demo')}>
              <Newspaper className="size-4" /> {t('Open the demo')}
            </Button>
          </Way>
          <Way
            title={t('Read your own news')}
            about={t(
              'Everything stays in this browser, and in your own storage such as Dropbox if you want. Most websites only let an app read their news, so you also need Flugpost on your phone or computer.',
            )}
          >
            <Button look="solid" onClick={() => choose('own')}>
              <BookOpen className="size-4" /> {t('Start in this browser')}
            </Button>
          </Way>
        </div>
        <p className="border-line border-t pt-4 text-muted text-sm leading-relaxed">
          {t(
            'A browser can lose what it keeps. So for your own news, sync regularly or export a backup from time to time.',
          )}
        </p>
      </div>
    </Front>
  )
}
