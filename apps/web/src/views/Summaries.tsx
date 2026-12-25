import { useAiTrouble } from '@flugpost/app/ai'
import { guessLanguage } from '@flugpost/app/content'
import { useClient, useData, useRun } from '@flugpost/app/data'
import { dropTeaser, markSummary } from '@flugpost/app/home'
import { language, longTime, plural, t } from '@flugpost/app/language'
import { shown } from '@flugpost/app/shown'
import { canListen, listenToMarkdown } from '@flugpost/app/speech'
import {
  factsOf,
  type Length,
  lengths,
  nextSummary,
  type SummaryFilter,
  scheduleLine,
  sourcesOf,
  summaryFilters,
  toShare,
  useNewSummary,
} from '@flugpost/app/summaries'
import { toast } from '@flugpost/app/toast'
import { firstLine, type Source, type Summary } from '@flugpost/core'
import {
  ArrowLeft,
  Ellipsis,
  FileDown,
  FileText,
  NotebookPen,
  Plus,
  Share2,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSingle } from '../app/platform.ts'
import { cameBack, goBack, leadTo, navigate, pathOf } from '../app/router.ts'
import { useComing } from '../app/told.ts'
import { canShare, useFiles } from '../reading/actions.ts'
import { AiText } from '../reading/Content.tsx'
import { useSameLine } from '../reading/open.tsx'
import {
  Button,
  Dialog,
  Empty,
  Field,
  Loading,
  Problem,
  Segments,
  Spinner,
  useConfirm,
} from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'

/** What the list showed last. An article of a summary takes the place of this page, and the way back leads here. */
let last: { filter: SummaryFilter; limit?: number } = { filter: 'every' }

export function Summaries({ id }: { id?: string }) {
  const [{ filter, limit }, setShown] = useState<typeof last>(() =>
    cameBack() ? last : { filter: 'every' },
  )
  useEffect(() => {
    last = { filter, limit }
  }, [filter, limit])
  const [creating, setCreating] = useState(false)
  const trouble = useAiTrouble()
  const kind = filter === 'every' ? undefined : filter
  const { data, error, refetch } = useData('summaries.list', { kind, limit }, { keep: true })
  const { data: settings } = useData('settings.get')
  const { data: feeds } = useData('feeds.list')
  // Nothing arrives without feeds, so there is nothing to write about either.
  const hasFeeds = feeds?.feeds.length !== 0
  // Beside the list there is always one open. On a phone there is only the list.
  const shown = id ?? data?.[0]?.id
  const isAlone = useSingle()
  const client = useClient()
  const open = isAlone ? id : shown
  useEffect(() => void (open && markSummary(client, open)), [client, open])

  return (
    <div className="split" data-open={Boolean(id)}>
      <section className="pane list" aria-label={t('Summaries')}>
        <header className="pane-head">
          <h1 className="head flex-1 text-lg">{t('Summaries')}</h1>
          {hasFeeds && (
            <Button small onClick={() => setCreating(true)}>
              <Plus className="size-4" /> {t('New')}
            </Button>
          )}
        </header>
        <div className="flex-none px-5 pt-3 pb-1">
          <Segments<SummaryFilter>
            label={t('Which summaries')}
            value={filter}
            options={summaryFilters()}
            onChange={(filter) => setShown({ filter })}
            className="segments-small segments-tabs"
          />
          {settings && hasFeeds && (
            <p className="pt-2.5 pb-1.5 text-muted text-sm">
              {scheduleLine(
                settings.digests,
                filter,
                Date.now(),
                data?.map(({ id }) => id),
              )}{' '}
              <a
                className="link reach inline-block"
                href={pathOf({ view: 'settings', id: 'summaries' })}
              >
                {t(nextSummary(settings.digests, filter, Date.now()) ? 'Change' : 'Switch on')}
              </a>
            </p>
          )}
        </div>
        <div className="pane-scroll">
          {trouble && (
            <p className="border-line border-b px-5 py-3 text-alert">
              {trouble}{' '}
              <a className="link reach inline-block" href={pathOf({ view: 'settings', id: 'ai' })}>
                {t('AI settings')}
              </a>
            </p>
          )}
          {error ? (
            <Problem error={error} retry={() => void refetch()} />
          ) : !data ? (
            <Loading />
          ) : data.length === 0 && !hasFeeds ? (
            <Empty
              title={t('No feeds yet')}
              action={
                <Button look="solid" onClick={() => navigate({ view: 'feeds', id: 'discover' })}>
                  {t('Discover feeds')}
                </Button>
              }
            >
              {t('Follow a few websites, and summaries of their articles appear here.')}
            </Empty>
          ) : data.length === 0 ? (
            <Empty
              title={t('No summaries yet')}
              action={
                <Button look="solid" onClick={() => setCreating(true)}>
                  {t('Write the first one')}
                </Button>
              }
            >
              {t('They compare what your outlets say. You can ask for one at any time.')}
            </Empty>
          ) : (
            data.map((summary) => (
              <a
                key={summary.id}
                href={pathOf({ view: 'summaries', id: summary.id })}
                className="row"
                aria-current={summary.id === (isAlone ? id : shown) || undefined}
                lang={guessLanguage(summary.content)}
              >
                <span className="min-w-0">
                  <span className="row-title">{summary.title}</span>
                  <span className="row-excerpt">{firstLine(summary.content)}</span>
                  <span className="meta" lang={language}>
                    {factsOf(summary).map((fact) => (
                      <span key={fact}>{fact}</span>
                    ))}
                  </span>
                </span>
              </a>
            ))
          )}
          {data && data.length >= (limit ?? 40) && (
            <div className="grid justify-items-center p-5">
              <Button onClick={() => setShown({ filter, limit: data.length + 100 })}>
                {t('Show older ones')}
              </Button>
            </div>
          )}
        </div>
      </section>
      <div className="pane article">
        {shown ? <SummaryView key={shown} id={shown} /> : <div className="reader-blank" />}
      </div>
      <Create
        open={creating}
        length={filter === 'week' || filter === 'month' ? filter : 'day'}
        onClose={() => setCreating(false)}
      />
    </div>
  )
}

function SummaryView({ id }: { id: string }) {
  const run = useRun()
  const files = useFiles('summaryId')
  const { data: summary, error } = useData('summaries.get', { id })
  const { data: settings } = useData('settings.get')
  const { isComing, problem, again } = useComing(id)
  const [dialog, confirm] = useConfirm()
  const scroller = useRef<HTMLDivElement>(null)
  useSameLine(() => scroller.current, undefined, Boolean(summary) && !error)
  // Whoever reads one of its articles goes on with the next one of them.
  useEffect(() => {
    if (!summary) return
    const { named, others } = sourcesOf(summary)
    shown.set({
      list: { view: 'summaries', id: summary.id },
      ids: [...named, ...others].map(({ id }) => id),
    })
  }, [summary])
  const back = (
    <Button look="quiet" className="back back-phone" onClick={() => goBack({ view: 'summaries' })}>
      <ArrowLeft className="size-5" /> {t('Back')}
    </Button>
  )
  if (error && !isComing)
    return (
      <>
        <div className="reader-tools">{back}</div>
        <Problem error={problem ?? error} retry={problem ? again : undefined} />
      </>
    )
  if (!summary) return <Loading />

  return (
    <>
      <div className="reader-tools">
        {back}
        <div className="ms-auto flex items-center">
          {canListen() && (
            <Button
              look="quiet"
              data-listen
              title={`${t('Read aloud')} (l)`}
              onClick={() =>
                listenToMarkdown({ view: 'summaries', id }, summary.title, summary.content)
              }
            >
              <Volume2 className="size-[1.1rem]" /> {t('Read aloud')}
            </Button>
          )}
          <Menu
            label={t('More')}
            shortcut="."
            trigger={<Ellipsis className="size-5" />}
            items={[
              canShare() && {
                label: t('Share'),
                icon: <Share2 />,
                run: () => void navigator.share(toShare(summary)).catch(() => {}),
              },
              {
                label: t('Copy as Markdown'),
                icon: <FileText />,
                run: () => void files.copyMarkdown(id),
              },
              {
                label: t('Save as Markdown file'),
                icon: <FileDown />,
                run: () => void files.saveMarkdown(id),
              },
              Boolean(settings?.markdown.vault || settings?.markdown.folder) && {
                label: t('Open in Obsidian'),
                icon: <NotebookPen />,
                run: () => void files.openInObsidian(id, settings?.markdown.vault ?? ''),
              },
              'line',
              {
                label: t('Delete'),
                icon: <Trash2 />,
                danger: true,
                run: async () => {
                  const question = {
                    title: t('Delete this summary?'),
                    text: t('This cannot be undone. The articles stay.'),
                    action: t('Delete'),
                  }
                  if (!(await confirm(question))) return
                  if ((await run('summaries.remove', { id })) === false) return
                  dropTeaser(id)
                  navigate({ view: 'summaries' }, { replace: true })
                },
              },
            ]}
          />
        </div>
      </div>
      <div ref={scroller} className="pane-scroll reader">
        <article className="reader-body">
          <div className="reader-text">
            <h1 className="reader-title head" lang={guessLanguage(summary.content)}>
              {summary.title}
            </h1>
            <div className="mt-3 flex flex-wrap gap-x-2.5 text-[0.9375rem] text-muted">
              {factsOf(summary).map((fact) => (
                <span key={fact}>{fact}</span>
              ))}
            </div>
            <WrittenBy summary={summary} />
            <div className="mt-7">
              <AiText text={summary.content} sources={summary.sources} />
            </div>
            {summary.sources.length > 0 && <Sources summary={summary} />}
          </div>
        </article>
      </div>
      {dialog}
    </>
  )
}

/** The summary whose sources are unfolded. Whoever comes back from one of them goes on with the next. */
let unfolded: string | undefined

function Sources({ summary }: { summary: Summary }) {
  const { named, others } = sourcesOf(summary)
  const show = (sources: Source[]) => (
    <ol className="mt-2 text-[0.9375rem]">
      {sources.map((source) => (
        <li key={source.id} className="outside wrap-anywhere" lang={guessLanguage(source.title)}>
          <a
            className="block pointer-coarse:py-[0.7rem] py-1.5 hover:underline"
            href={pathOf({ view: 'summaries', id: summary.id, article: source.id })}
          >
            <span className="text-muted">{source.outlet}</span> {source.title}
          </a>
        </li>
      ))}
    </ol>
  )
  return (
    <details
      className="mt-10 border-line border-t pt-4"
      open={unfolded === summary.id}
      onToggle={({ currentTarget }) => {
        unfolded = currentTarget.open ? summary.id : undefined
      }}
    >
      <summary className="cursor-pointer font-semibold">
        {plural(summary.sources.length, '{n} source', '{n} sources')}
      </summary>
      {named.length > 0 && show(named)}
      {named.length > 0 && others.length > 0 && (
        <h2 className="mt-5 text-muted text-sm">{t('Not mentioned in the summary')}</h2>
      )}
      {others.length > 0 && show(others)}
    </details>
  )
}

function WrittenBy({ summary }: { summary: Summary }) {
  const { data: ai } = useData('ai.state')
  if (!summary.model)
    return (
      <p className="change text-muted">
        {t('Put together without AI.')}{' '}
        <a className="link" href={pathOf({ view: 'settings', id: 'ai' })}>
          {ai?.ready.chat ? t('The AI settings say why') : t('Connect an AI for written summaries')}
        </a>
      </p>
    )
  return (
    <details className="change">
      <summary className="cursor-pointer">
        <span className="font-semibold text-ai">{t('Written by AI')}</span>{' '}
        <span className="text-muted">
          {summary.model}, {longTime(summary.endsAt)}
        </span>
      </summary>
      <p className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-ui border border-line bg-raised p-3 text-xs leading-relaxed">
        {summary.prompt}
      </p>
    </details>
  )
}

function Create({
  open,
  length,
  onClose,
}: {
  open: boolean
  /** What the list shows is what someone most likely wants. */
  length: Length
  onClose: () => void
}) {
  const { period, topic, change, busy, write } = useNewSummary()
  const { data: ai } = useData('ai.state')
  const isPlain = ai && !ai.ready.chat
  // A topic that was typed before the window closed is still there, together with its time.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (open && !topic) change({ period: length })
  }, [open])
  return (
    <Dialog title={t('New summary')} open={open} onClose={onClose}>
      <form
        className="grid gap-5"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = event.currentTarget
          const id = await write()
          if (!id) return
          const show = () => leadTo({ view: 'summaries', id })
          // Whoever closed the window in the meantime does something else by now, and goes there when they like.
          if (form.isConnected) show()
          else toast(t('Your summary is ready'), { action: { label: t('Open'), run: show } })
        }}
      >
        <div className="grid justify-items-start gap-2">
          <span className="font-semibold text-[0.9375rem]">{t('Time')}</span>
          <Segments
            label={t('Time')}
            className="segments-tabs max-[520px]:justify-self-stretch"
            value={period}
            options={lengths()}
            onChange={(period) => change({ period })}
          />
        </div>
        <Field
          label={t('Topic')}
          placeholder={t('Everything')}
          hint={t('For example night trains, Linux or the name of a company')}
          value={topic}
          onChange={(event) => change({ topic: event.target.value })}
        />
        {isPlain && (
          <p className="text-muted">
            {t('Without an AI you get the most reported stories as a list.')}{' '}
            <a className="link" href={pathOf({ view: 'settings', id: 'ai' })}>
              {t('Connect an AI')}
            </a>
          </p>
        )}
        <Button look="solid" type="submit" disabled={busy} className="justify-self-end">
          {busy ? <Spinner /> : !isPlain && <Sparkles className="size-4" />}
          {t(busy ? 'Reading the articles' : isPlain ? 'Make the list' : 'Write the summary')}
        </Button>
      </form>
    </Dialog>
  )
}
