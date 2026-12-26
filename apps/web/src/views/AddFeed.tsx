import { isAddress, languageFrom, useAddFeed } from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { isMailAddress, mailWindow } from '@flugpost/app/mail'
import { Plus } from 'lucide-react'
import { useEffect } from 'react'
import { siteOffer } from '../app/arrivals.ts'
import { Button } from '../ui/index.tsx'
import { Found, NewsAbout, openFeed, ServicesFor } from './Sources.tsx'

/** Adds a feed by the address of a feed or a website. When a site offers several, the person chooses. */
export function AddFeed({
  stay,
  focus,
  onAdded,
}: {
  stay?: boolean
  focus?: boolean
  onAdded?: () => void
}) {
  const open = stay ? undefined : openFeed
  const finder = useAddFeed(open)
  const { text, setText, busy, problem } = finder
  const find = async (words?: string) => {
    if (await finder.find(words)) onAdded?.()
  }
  const offer = siteOffer.use()
  // biome-ignore lint/correctness/useExhaustiveDependencies: every shared website is looked for once
  useEffect(() => {
    if (!offer) return
    siteOffer.set(undefined)
    setText(offer)
    void find(offer)
  }, [offer])
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          // The first screen has no window for a mailbox yet.
          if (isMailAddress(text) && !stay)
            mailWindow.set({ address: text.trim(), isConnecting: true })
          else void find()
        }}
      >
        <input
          className="input"
          aria-label={t('Website or feed')}
          placeholder={t('Name or website')}
          autoCapitalize="none"
          spellCheck={false}
          // biome-ignore lint/a11y/noAutofocus: someone who came here to add a website types it straight away
          autoFocus={focus}
          value={text}
          aria-invalid={Boolean(problem)}
          onChange={(event) => setText(event.target.value)}
        />
        <Button look="solid" type="submit" busy={busy} disabled={!text.trim()}>
          {!busy && <Plus className="size-4" />}
          {t('Add')}
        </Button>
      </form>
      <Found finder={finder} onAdded={onAdded} />
      {!finder.found && <ServicesFor text={text} open={open} onAdded={onAdded} />}
      {(problem || finder.found?.[0]?.isAbout) && !isAddress(text) && !text.includes('@') && (
        <NewsAbout
          finder={finder}
          language={languageFrom(navigator.languages)}
          open={open}
          onAdded={onAdded}
        />
      )}
    </div>
  )
}
