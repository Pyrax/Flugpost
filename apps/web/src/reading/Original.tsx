import { useParts } from '@flugpost/app/article'
import { langOf } from '@flugpost/app/content'
import { t } from '@flugpost/app/language'
import type { Article, Element, Node } from '@flugpost/core'
import { isIcon } from '@flugpost/core/content/nodes'
import { playersOnlyIn } from '@flugpost/core/content/whole'
import { type ReactNode, useMemo } from 'react'
import { useChoice } from './Change.tsx'
import { Content } from './Content.tsx'

/** All that the original says and shows, without the picture that is above it already. */
function useOriginal(article: Article): Node[] {
  const { start, rest } = useParts(article)
  return useMemo(() => [...start, ...rest], [start, rest])
}

/** AI writes only words. What there is to hear or to watch in the original stays above them. */
export function Players({ article }: { article: Article }) {
  const nodes = useOriginal(article)
  const players = useMemo(() => playersOnlyIn(nodes, []), [nodes])
  return (
    players.length > 0 && (
      <div className="mb-6">
        <Content nodes={players} lang={langOf(article)} />
      </div>
    )
  )
}

const has = (nodes: Node[], tag: Element['tag']): boolean =>
  nodes.some(
    (node) =>
      typeof node !== 'string' &&
      ((node.tag === tag && !(tag === 'img' && isIcon(node))) || has(node.children, tag)),
  )

/** Below a translation: what it lacks, and the way there. */
export function OnlyInOriginal({
  article,
  before,
}: {
  article: Article
  /** The article when it was opened. The players of that one are above the text. */
  before: Article
}) {
  const nodes = useOriginal(article)
  const known = useOriginal(before)
  const what = [
    playersOnlyIn(nodes, known).length > 0 && t('films or sound'),
    has(nodes, 'img') && t('pictures'),
    has(nodes, 'table') && t('tables'),
    has(nodes, 'math') && t('formulas'),
    has(nodes, 'pre') && t('code'),
  ].filter(Boolean)
  return (
    what.length > 0 && (
      <ToOriginal article={article}>
        {t('Only in the original: {what}.', { what: what.join(', ') })}
      </ToOriginal>
    )
  )
}

/** Only the beginning is translated, and nothing translates the rest, for instance because that was switched off. */
export const RestInOriginal = ({ article }: { article: Article }) => (
  <ToOriginal article={article}>{t('Only the beginning is translated.')}</ToOriginal>
)

function ToOriginal({ article, children }: { article: Article; children: ReactNode }) {
  const choose = useChoice(article)
  return (
    <p className="text-[0.9375rem] text-muted">
      {children}{' '}
      <button
        type="button"
        className="ms-1 text-accent underline-offset-4 hover:underline"
        onClick={() => choose(true)}
      >
        {t('Read the original')}
      </button>
    </p>
  )
}
