import { discussionOf } from '@flugpost/app/discussion'
import type { ArticleRow } from '@flugpost/core'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'

/** Below the title, for whoever wants to know what others say before reading. It is there again below the text. */
export function Discussion({ article }: { article: ArticleRow }) {
  // The feed may name it while someone is reading. Then the text must not move for it.
  const [found] = useState(() => discussionOf(article))
  if (!found) return null
  return (
    <p className="mt-2.5 text-[0.9375rem] print:hidden">
      <a
        href={found.url}
        target="_blank"
        rel="noopener noreferrer"
        className="link reach inline-flex items-center gap-1.5"
      >
        <span className="wrap-anywhere">{found.label}</span>
        <ExternalLink className="size-3.5 flex-none" />
      </a>
    </p>
  )
}
