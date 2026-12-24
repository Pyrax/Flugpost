import { compareLines, compareTexts, type Part } from '@flugpost/app/changes'
import { guessLanguage } from '@flugpost/app/content'
import { plural, t } from '@flugpost/app/language'
import { countWords, fromMarkdown, type Node, toText } from '@flugpost/core'
import { ChevronDown } from 'lucide-react'
import { useMemo } from 'react'
import { Words } from './Content.tsx'

interface Side {
  /** What to say about something that only this version has. */
  only: string
  lang?: string
}

interface Sides {
  before: Side
  after: Side
}

/**
 * Two versions of a text. The newer one is there to be read as always. What each of its paragraphs was before stands
 * small below it, or beside it where there is room.
 */
export function Comparison({ parts, sides }: { parts: Part[]; sides: Sides }) {
  return (
    <div className="compare">
      {parts.map((part, index) => (
        // The parts are made once from two finished texts, so the position is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <Pair key={index} part={part} sides={sides} />
      ))}
    </div>
  )
}

function Pair({ part: { before, after, differs }, sides }: { part: Part; sides: Sides }) {
  if (after.length === 0) return <Gone nodes={before} side={sides.before} />
  return (
    <div className="part">
      <Words nodes={after} lang={sides.after.lang} />
      {differs === 'not' ? (
        <p className="origin">{t('Not changed')}</p>
      ) : before.length > 0 ? (
        <div className="origin">
          <Words small nodes={before} lang={sides.before.lang} />
        </div>
      ) : (
        !isHeading(after) && <p className="origin">{sides.after.only}</p>
      )}
    </div>
  )
}

/** Headings help to read, and say nothing that would be missing. */
const isHeading = (nodes: Node[]) =>
  nodes.every((node) => typeof node === 'object' && /^h\d$/.test(node.tag))

/** What the newer version has left out. It opens on demand, because the newer one is what counts. */
const Gone = ({ nodes, side }: { nodes: Node[]; side: Side }) => (
  <div className="part">
    <details className="origin group">
      <summary>
        {side.only}, {plural(countWords(toText(nodes)), '{n} word', '{n} words')}
        <ChevronDown className="size-3.5 flex-none transition-transform group-open:rotate-180" />
      </summary>
      <Words small nodes={nodes} lang={side.lang} />
    </details>
  </div>
)

const byAi = (before?: string, after?: string): Sides => ({
  before: { only: t('Only in the original'), lang: before },
  after: { only: t('Only in the AI version'), lang: after },
})

interface Texts<Original> {
  before: Original
  /** What the AI made of it. */
  after: string
  /** The language of the original, if the feed says so. */
  lang?: string
}

/** The title or summary by AI, and small below it the original. */
export function LineComparison({ before, after, lang }: Texts<string>) {
  const part = useMemo(() => compareLines(before, after), [before, after])
  return <Pair part={part} sides={byAi(guessLanguage(before) ?? lang, guessLanguage(after))} />
}

/** An article by AI, as Markdown, and below each paragraph what it was made from. */
export function TextComparison({ before, after, lang }: Texts<Node[]>) {
  const parts = useMemo(() => compareTexts(before, fromMarkdown(after)), [before, after])
  return (
    <>
      {parts.some(({ differs }) => differs === 'words') && (
        <p className="-mt-2 text-muted text-sm">
          {t('If only some words of a paragraph differ, they are marked.')}
        </p>
      )}
      <Comparison parts={parts} sides={byAi(lang, guessLanguage(after))} />
    </>
  )
}
