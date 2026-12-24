import { useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { usePictures } from '@flugpost/app/pictures'
import type { Article } from '@flugpost/core'
import { ImageDown, Lock } from 'lucide-react'
import { type MouseEvent, type ReactNode, useState } from 'react'
import { Button } from '../ui/index.tsx'
import { AllPictures } from './Picture.tsx'

/**
 * A picture in an email is loaded from the sender, who learns from it that someone opened the email, when and where. So
 * the pictures of all emails wait until the person wants to see them.
 */
export function EmailPictures({ article, children }: { article: Article; children: ReactNode }) {
  const run = useRun()
  const usual = usePictures()
  const [isWanted, setWanted] = useState(false)
  const { feedId, mail, content } = article
  if (!mail) return children
  const waits = !isWanted && !mail.pictures
  const show = ({ currentTarget }: MouseEvent<HTMLElement>) => {
    // The button goes away, and whoever uses a keyboard reads on.
    currentTarget.closest<HTMLElement>('.reader')?.focus({ preventScroll: true })
    setWanted(true)
  }
  return (
    // What was chosen for this feed counts more than the settings, except that the pictures still wait for Wi-Fi.
    <AllPictures value={waits ? 'none' : isWanted || usual === 'never' ? 'now' : undefined}>
      {waits && content.includes('<img') && (
        <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.9375rem] text-muted">
          <p className="basis-full">
            {t('The pictures would tell the sender that you opened this email.')}
          </p>
          <Button small onClick={show}>
            <ImageDown className="size-4" /> {t('Show pictures')}
          </Button>
          <Button
            small
            look="quiet"
            onClick={(event) => {
              show(event)
              void run('feeds.update', { id: feedId, options: { pictures: true } })
            }}
          >
            {t('Always in this feed')}
          </Button>
        </div>
      )}
      {children}
    </AllPictures>
  )
}

/** Whether an AI must not have this article until the person allows it. */
export const isPrivate = (article?: Article) => Boolean(article?.mail && !article.mail.outside)

/** Opens all emails of a feed for the AI, and for the services that get something on their own. */
export function useOpenUp({ feedId }: Pick<Article, 'feedId'>) {
  const run = useRun()
  return () => run('feeds.update', { id: feedId, options: { outside: true } })
}

/** Takes the place of what one could ask about an article. */
export function PrivateEmail({ article }: { article: Article }) {
  const openUp = useOpenUp(article)
  return (
    <div className="grid justify-items-start gap-3">
      <p className="head flex items-center gap-2.5 text-xl">
        <Lock className="size-5 flex-none text-accent" /> {t('This email is private')}
      </p>
      <p className="text-muted leading-relaxed">
        {t(
          'The assistant cannot read it. If you allow it, your AI and the services you connected may get all emails of {name}.',
          { name: article.feedTitle },
        )}
      </p>
      <Button onClick={() => void openUp()}>{t('Allow it')}</Button>
    </div>
  )
}
