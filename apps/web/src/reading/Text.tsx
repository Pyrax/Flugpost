import { useParts, type useWholeArticle } from '@flugpost/app/article'
import { langOf } from '@flugpost/app/content'
import { t } from '@flugpost/app/language'
import { inVersion } from '@flugpost/app/original'
import { useTranslation } from '@flugpost/app/translation'
import type { Article } from '@flugpost/core'
import { isFromBefore } from '@flugpost/core/content/whole'
import { ChevronsDown } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button, cx, Spinner } from '../ui/index.tsx'
import { ArticleText, useChoice, useVersion, WithEdits } from './Change.tsx'
import { Content } from './Content.tsx'
import { EmailPictures } from './Email.tsx'
import { Translating } from './Translating.tsx'

type Whole = ReturnType<typeof useWholeArticle>

/** The text of an article in the version that someone wants, and what the rest of the page has to know about it. */
export function useText(article: Article, whole: Whole, showsMinutes: boolean) {
  const version = useVersion(article.id)
  const isOriginal = version === 'original'
  const translation = useTranslation(article, !whole.isBusy && !isOriginal)
  const note = translation && <Translating {...translation} />
  /** Without a single paragraph, there is only the original to read. Whoever reads it already is not disturbed. */
  const hasFailed = Boolean(translation?.problem && !translation.text && !isOriginal)
  const isWriting = translation && !translation.problem && !translation.isWaiting
  const isGrowing = whole.isComing || Boolean(isWriting && !isOriginal)
  const [before] = useState(article)
  const { start } = useParts(before)
  const { change } = article
  // Its language was in doubt until the whole article came. By then, someone is reading what was there, so that stays.
  const until = !before.translateInto && !before.change?.content && (
    <EmailPictures article={before}>
      <Content nodes={start} lang={langOf(before)} />
    </EmailPictures>
  )
  // A title that is translated together with the text would move the original while someone reads it.
  const known = isOriginal && !before.change?.title ? withTitleOf(before, article) : article
  const hasSwitch = Boolean(change?.content || (translation && !hasFailed))
  return {
    /** The article with the title that belongs to this text. */
    head: hasSwitch ? inVersion(known, isOriginal) : known,
    /** Someone can choose between the versions, of the title as well. */
    hasSwitch,
    isGrowing,
    text: (
      <WithEdits article={article}>
        <ArticleText
          article={article}
          version={version}
          coming={translation && !hasFailed ? { text: translation.text, until } : undefined}
          end={
            note ??
            (change?.lacksRest ? (
              <RestInOriginal article={article} />
            ) : (
              change?.isTranslation && <More article={article} whole={whole} />
            ))
          }
        >
          {hasFailed && !until && note}
          <EmailPictures article={article}>
            <Text article={article} whole={whole} showsMinutes={showsMinutes}>
              {hasFailed && until && note}
            </Text>
          </EmailPictures>
        </ArticleText>
      </WithEdits>
    ),
  }
}

/** Only the beginning is translated, and nothing translates the rest, for instance because that was switched off. */
function RestInOriginal({ article }: { article: Article }) {
  const choose = useChoice(article)
  return (
    <p className="text-[0.9375rem] text-muted">
      {t('Only the beginning is translated.')}{' '}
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

/** The article with the title that it had before AI wrote one. */
const withTitleOf = (before: Article, article: Article): Article => ({
  ...article,
  title: before.title,
  change: article.change && before.change && { ...article.change, title: null },
})

/** What the feed sent stays at the top. The whole article follows below it, by itself or on demand. */
function Text({
  article,
  whole,
  showsMinutes,
  children,
}: {
  article: Article
  whole: Whole
  /** What follows below the lines that someone is reading. */
  children?: ReactNode
  /** The facts at the top do not tell how long the whole article is. */
  showsMinutes: boolean
}) {
  const { start, rest, goesOn } = useParts(article)
  const lang = langOf(article)
  // The feed has edited what it sends, and the rest was loaded before that.
  const isOld = isFromBefore(article)
  const [wasWhole] = useState(whole.state === 'here')
  return (
    <div className="grid grid-cols-1 gap-5">
      <Content nodes={start} lang={lang} />
      {children}
      {!whole.isComing && rest.length > 0 && (!goesOn || isOld) && (
        <p className="rest">
          {t(isOld ? 'The whole article, from before the edit' : 'The whole article')}
          {showsMinutes && article.minutes && <span>{t('{n} min', { n: article.minutes })}</span>}
        </p>
      )}
      {rest.length > 0 && (
        <div className={cx('grid grid-cols-1 gap-5', !wasWhole && 'appear')}>
          <Content nodes={rest} lang={lang} />
        </div>
      )}
      <More article={article} whole={whole} />
    </div>
  )
}

/** Below a teaser: the way to the whole article, that it is coming, or why it is not. */
function More({
  article,
  whole: { state, isComing, note, load },
}: {
  article: Article
  whole: Whole
}) {
  if (isComing)
    return (
      <p className="rest" role="status">
        <Spinner /> {t('Loading the whole article')}
      </p>
    )
  if (state === 'refused')
    return (
      <p className="text-[0.9375rem] text-muted" role="status">
        {note}{' '}
        {article.more !== 'no' && (
          <button
            type="button"
            className="ms-1 text-accent underline-offset-4 hover:underline"
            onClick={() => void load()}
          >
            {t('Try again')}
          </button>
        )}
      </p>
    )
  if (state === 'here') return null
  return (
    <Button
      look="solid"
      data-whole
      className="justify-self-start"
      disabled={state === 'loading'}
      onClick={() => void load()}
    >
      {state === 'loading' ? <Spinner /> : <ChevronsDown className="size-[1.1rem]" />}
      {t(state === 'loading' ? 'Loading the whole article' : 'Load the whole article')}
    </Button>
  )
}
