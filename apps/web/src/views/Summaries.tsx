import { useAiTrouble } from '@flugpost/app/ai'
import { guessLanguage } from '@flugpost/app/content'
import { useClient, useData, useRun } from '@flugpost/app/data'
import { dropTeaser, markSummary } from '@flugpost/app/home'
import { longTime, plural, t } from '@flugpost/app/language'
import { canListen, listenToMarkdown } from '@flugpost/app/speech'
import {
  factsOf,
  type Length,
  lengths,
  nextSummary,
  type SummaryFilter,
  scheduleLine,
  summaryFilters,
  useNewSummary,
} from '@flugpost/app/summaries'
import type { Summary } from '@flugpost/core'
import {
  ArrowLeft,
  Ellipsis,
  FileDown,
  FileText,
  NotebookPen,
  Plus,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { isNarrow } from '../app/platform.ts'
import { goBack, navigate, pathOf } from '../app/router.ts'
import { useFiles } from '../reading/actions.ts'
import { AiText } from '../reading/Content.tsx'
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

export function Summaries({ id }: { id?: string }) {
  const [filter, setFilter] = useState<SummaryFilter>('every')
  const [creating, setCreating] = useState(false)
  const trouble = useAiTrouble()
  const kind = filter === 'every' ? undefined : filter
  const { data, error, refetch } = useData('summaries.list', { kind }, { keep: true })
  const { data: settings } = useData('settings.get')
  // Beside the list there is always one open. On a phone there is only the list.
  const shown = id ?? data?.[0]?.id
  const isAlone = isNarrow()
  const client = useClient()
  const open = isAlone ? id : shown
  useEffect(() => void (open && markSummary(client, open)), [client, open])

  return (
    <div className="split" data-open={Boolean(id)}>
      <section className="pane list" aria-label={t('Summaries')}>
        <header className="pane-head">
          <h1 className="head flex-1 text-lg">{t('Summaries')}</h1>
          <Button small onClick={() => setCreating(true)}>
            <Plus className="size-4" /> {t('New')}
          </Button>
        </header>
        <div className="flex-none px-5 pt-3 pb-1">
          <Segments<SummaryFilter>
            label={t('Which summaries')}
            value={filter}
            options={summaryFilters()}
            onChange={setFilter}
            className="segments-small"
          />
          {settings && (
            <p className="pt-2.5 pb-1.5 text-muted text-sm">
              {scheduleLine(settings.digests, filter)}{' '}
              <a className="link" href={pathOf({ view: 'settings', id: 'summaries' })}>
                {t(nextSummary(settings.digests, filter, Date.now()) ? 'Change' : 'Switch on')}
              </a>
            </p>
          )}
        </div>
        <div className="pane-scroll">
          {trouble && <p className="border-line border-b px-5 py-3 text-alert">{trouble}</p>}
          {error ? (
            <Problem error={error} retry={() => void refetch()} />
          ) : !data ? (
            <Loading />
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
              >
                <span className="min-w-0">
                  <span className="row-title" lang={guessLanguage(summary.content)}>
                    {summary.title}
                  </span>
                  <span className="meta">
                    {factsOf(summary).map((fact) => (
                      <span key={fact}>{fact}</span>
                    ))}
                  </span>
                </span>
              </a>
            ))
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
  const [dialog, confirm] = useConfirm()
  const back = (
    <Button look="quiet" className="back back-phone" onClick={() => goBack({ view: 'summaries' })}>
      <ArrowLeft className="size-5" /> {t('Back')}
    </Button>
  )
  if (error)
    return (
      <>
        <div className="reader-tools">{back}</div>
        <Problem error={error} />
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
              onClick={() =>
                listenToMarkdown({ view: 'summaries', id }, summary.title, summary.content)
              }
            >
              <Volume2 className="size-[1.1rem]" /> {t('Read aloud')}
            </Button>
          )}
          <Menu
            label={t('More')}
            trigger={<Ellipsis className="size-5" />}
            items={[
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
              Boolean(settings?.markdown.vault) && {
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
                  if (!(await confirm({ title: t('Delete this summary?'), action: t('Delete') })))
                    return
                  if ((await run('summaries.remove', { id })) === false) return
                  dropTeaser(id)
                  navigate({ view: 'summaries' }, { replace: true })
                },
              },
            ]}
          />
        </div>
      </div>
      <div className="pane-scroll reader">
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
            {summary.sources.length > 0 && (
              <details className="mt-10 border-line border-t pt-4">
                <summary className="cursor-pointer font-semibold">
                  {plural(summary.sources.length, '{n} source', '{n} sources')}
                </summary>
                <ol className="mt-3 grid gap-2.5 text-[0.9375rem]">
                  {summary.sources.map((source) => (
                    <li key={source.id} className="outside" lang={guessLanguage(source.title)}>
                      <a
                        className="hover:underline"
                        href={pathOf({ view: 'summaries', id, article: source.id })}
                      >
                        <span className="text-muted">{source.outlet}</span> {source.title}
                      </a>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </div>
        </article>
      </div>
      {dialog}
    </>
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
          {summary.model}, {longTime(summary.createdAt)}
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new summary begins without a topic
  useEffect(() => {
    if (open) change({ topic: '', period: length })
  }, [open])
  return (
    <Dialog title={t('New summary')} open={open} onClose={onClose}>
      <form
        className="grid gap-5"
        onSubmit={async (event) => {
          event.preventDefault()
          const id = await write()
          if (!id) return
          onClose()
          navigate({ view: 'summaries', id })
        }}
      >
        <div className="grid justify-items-start gap-2">
          <span className="font-semibold text-[0.9375rem]">{t('Time')}</span>
          <Segments
            label={t('Time')}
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
        <Button look="solid" type="submit" disabled={busy} className="justify-self-end">
          {busy ? <Spinner /> : <Sparkles className="size-4" />}
          {t(busy ? 'Reading the articles' : 'Write the summary')}
        </Button>
      </form>
    </Dialog>
  )
}
