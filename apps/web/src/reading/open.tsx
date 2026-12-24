import { t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import { store } from '@flugpost/app/store'
import type { ArticleRow } from '@flugpost/core'
import { ALargeSmall } from 'lucide-react'
import type { ComponentType } from 'react'
import { Photo } from '../ui/index.tsx'

/*
 * What the keys and the themes need of an open article. The article itself is loaded right after the start, together
 * with everything that reads HTML and Markdown.
 */

export type Hero = ComponentType<{ article: ArticleRow }>

/** The plain photo above an article. Themes replace it with their own. */
export const PlainHero: Hero = ({ article }) => (
  <Photo src={article.imageUrl} eager className="hero" />
)

/** The article someone wants to pass on, see SendTo.tsx. */
export const sendTo = store<string | undefined>(undefined)

/** The article whose note is being written. */
export const noteEditor = store<string | undefined>(undefined)

/** Holds the line that someone is reading where it is, while the whole text gets another size. */
function holdLine() {
  const box = document.querySelector('.reader')
  // Below the title there is nothing to hold yet.
  if (!box?.scrollTop) return
  const line = box.getBoundingClientRect().top + box.clientHeight / 3
  const text = [...box.querySelectorAll('.prose > *')].find(
    (part) => part.getBoundingClientRect().bottom > line,
  )
  if (!text) return
  const { top, height } = text.getBoundingClientRect()
  const share = Math.max(0, line - top) / height
  const observer = new ResizeObserver(() => {
    const now = text.getBoundingClientRect()
    if (now.height === height) return
    observer.disconnect()
    box.scrollTop += now.top + share * now.height - Math.max(line, top)
  })
  observer.observe(text)
  setTimeout(() => observer.disconnect(), 1000)
}

/** Larger or smaller text, chosen while the article can be seen. */
export function useTextSize() {
  const { settings, set } = useSettings()
  const sizes = choices.textSize()
  const size = sizes.findIndex(([value]) => value === settings?.textSize)
  const resize = (step: 1 | -1) => {
    const [textSize] = sizes[size + step] ?? []
    if (!textSize || size < 0) return undefined
    return () => {
      holdLine()
      void set({ textSize })
    }
  }
  return {
    steps: t('Text size'),
    icon: <ALargeSmall />,
    value: sizes[size]?.[1] ?? '',
    less: resize(-1),
    more: resize(1),
  }
}
