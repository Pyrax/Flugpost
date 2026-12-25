import { useParts, type useWholeArticle } from '@flugpost/app/article'
import { langOf } from '@flugpost/app/content'
import { t } from '@flugpost/app/language'
import { inVersion } from '@flugpost/app/original'
import { type Translation, useTranslation } from '@flugpost/app/translation'
import type { Article } from '@flugpost/core'
import { isFromBefore } from '@flugpost/core/content/whole'
import { ChevronsDown } from 'lucide-react'
import { type MouseEvent, type ReactNode, useState } from 'react'
import { drawn, say } from '../app/wait.ts'
import { Button, cx, Spinner } from '../ui/index.tsx'
import { Remark } from '../ui/Remark.tsx'
import { ArticleText, isFromBeforeEdit, useVersion, WithEdits } from './Change.tsx'
import { Content } from './Content.tsx'
import { EmailPictures } from './Email.tsx'
import { OnlyInOriginal, Players, RestInOriginal } from './Original.tsx'
import { Outdated, Translating } from './Translating.tsx'

type Whole = ReturnType<typeof useWholeArticle>

const isComing = (translation?: Translation) =>
  Boolean(translation && !translation.problem && !translation.isWaiting)

/** What there is to say about the AI version of an article, above it or below it. */
function useNotes(article: Article, translation?: Translation) {
  const { change, editedAt } = article
  const [openedAt] = useState(Date.now)
  const isOld =
    isFromBeforeEdit(article) &&
    !isComing(translation) &&
    (!translation || translation.text === change?.content)
  const note = translation ? (
    <Translating {...translation} isOld={isOld} />
  ) : (
    isOld && <Outdated article={article} />
  )
  // One should know it before reading. But when the edit comes in the meantime, the text must not move.
  const isFirst = isOld && ((editedAt ?? 0) <= openedAt || Boolean(translation?.problem))
  return isFirst ? { above: note } : { below: note }
}

/** The text of an article in the version that someone wants, and what the rest of the page has to know about it. */
export function useText(article: Article, whole: Whole, showsMinutes: boolean) {
  const version = useVersion(article.id)
  const isOriginal = version === 'original'
  const translation = useTranslation(article, !whole.isBusy && !isOriginal)
  /** Without a single paragraph, there is only the original to read. Whoever reads it already is not disturbed. */
  const hasFailed = Boolean(translation?.problem && !translation.text && !isOriginal)
  const isGrowing = whole.isComing || (isComing(translation) && !isOriginal)
  const [before] = useState(article)
  const { start, pairs } = useParts(before)
  const { change } = article
  const { above, below } = useNotes(article, translation)
  // Its language was in doubt until the whole article came. By then, someone is reading what was there, so that stays.
  const until = !before.translateInto && !before.change?.content && (
    <EmailPictures article={before}>
      <Content nodes={start} lang={langOf(before)} pairs={pairs} />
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
          start={above}
          players={<Players article={before} />}
          end={
            below ||
            (change?.lacksRest ? (
              <RestInOriginal article={article} />
            ) : (
              change?.isTranslation && (
                <div className="grid gap-5">
                  <OnlyInOriginal article={article} before={before} />
                  <More article={article} whole={whole} />
                </div>
              )
            ))
          }
        >
          {hasFailed && !until && below}
          <EmailPictures article={article}>
            <Text article={article} whole={whole} showsMinutes={showsMinutes}>
              {hasFailed && until && below}
            </Text>
          </EmailPictures>
        </ArticleText>
      </WithEdits>
    ),
  }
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
  const { start, rest, goesOn, pairs } = useParts(article)
  const lang = langOf(article)
  // The feed has edited what it sends, and the rest was loaded before that.
  const isOld = isFromBefore(article)
  const [wasWhole] = useState(whole.state === 'here')
  // The rest may show that it is no comic, but by then someone is looking at the start.
  const [pairsBefore] = useState(pairs)
  return (
    <div className="grid grid-cols-1 gap-5">
      <Content nodes={start} lang={lang} pairs={pairsBefore} />
      {children}
      {!whole.isComing && rest.length > 0 && (!goesOn || isOld) && (
        <p className="rest">
          {t(isOld ? 'The whole article, from before the edit' : 'The whole article')}
          {showsMinutes && article.minutes && <span>{t('{n} min', { n: article.minutes })}</span>}
        </p>
      )}
      {rest.length > 0 && (
        <div className={cx('grid grid-cols-1 gap-5', !wasWhole && 'appear')}>
          <Content nodes={rest} lang={lang} pairs={pairs} />
        </div>
      )}
      <More article={article} whole={whole} />
    </div>
  )
}

/** The button goes with that. Whoever uses keys or a screen reader goes on at what has come in its place. */
async function press({ detail, currentTarget }: MouseEvent, load: Whole['load']): Promise<void> {
  const before = (currentTarget.closest('p') ?? currentTarget).previousElementSibling
  if (detail === 0) say(t('Loading the whole article'))
  await load()
  await drawn()
  if (detail !== 0 || document.activeElement !== document.body) return
  const next = before?.nextElementSibling
  const place = next?.querySelector<HTMLElement>('button, .prose > *') ?? next
  if (!(place instanceof HTMLElement)) return
  if (place.tabIndex < 0) place.tabIndex = -1
  place.focus({ preventScroll: true })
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
      <Remark
        role="status"
        label={article.more !== 'no' && t('Try again')}
        run={(event) => void press(event, load)}
      >
        {note}
      </Remark>
    )
  if (state === 'here') return null
  return (
    <Button
      look="solid"
      data-whole
      className="justify-self-start"
      disabled={state === 'loading'}
      onClick={(event) => void press(event, load)}
    >
      {state === 'loading' ? <Spinner /> : <ChevronsDown className="size-[1.1rem]" />}
      {t(state === 'loading' ? 'Loading the whole article' : 'Load the whole article')}
    </Button>
  )
}
