import { useAiTrouble } from '@flugpost/app/ai'
import { useClient, useData, useRun } from '@flugpost/app/data'
import { longTime, plural, t } from '@flugpost/app/language'
import { canListen, listenToMarkdown } from '@flugpost/app/speech'
import {
  factsOf,
  lengths,
  type SummaryFilter,
  summaryFilters,
  useNewSummary,
} from '@flugpost/app/summaries'
import { toast } from '@flugpost/app/toast'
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
import { openProgram } from '../app/platform.ts'
import { goBack, navigate, pathOf } from '../app/router.ts'
import { AiText } from '../reading/Content.tsx'
import {
  Button,
  cx,
  Dialog,
  Empty,
  Field,
  Loading,
  Problem,
  Segments,
  Spinner,
  saveFile,
  toClipboard,
  useConfirm,
} from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'

export function Summaries({ id }: { id?: string }) {
  const [filter, setFilter] = useState<SummaryFilter>('every')
  const [creating, setCreating] = useState(false)
  const trouble = useAiTrouble()
  const kind = filter === 'every' ? undefined : filter
  const { data, error, refetch } = useData('summaries.list', { kind }, { keep: true })
  const shown = id ?? data?.[0]?.id

  return (
    <div className="split" data-open={Boolean(id)}>
      <section className="pane list" aria-label={t('Summaries')}>
        <header className="pane-head">
          <h1 className="head flex-1 text-lg">{t('Summaries')}</h1>
          <Button small onClick={() => setCreating(true)}>
            <Plus className="size-4" /> {t('New')}
          </Button>
        </header>
        <div className="flex-none px-4 pt-3 pb-1">
          <Segments<SummaryFilter>
            label={t('Which summaries')}
            value={filter}
            options={summaryFilters()}
            onChange={setFilter}
            className="segments-small"
          />
        </div>
        <div className="pane-scroll">
          {trouble && <p className="border-line border-b px-4 py-3 text-alert">{trouble}</p>}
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
              {t('A daily summary is written every morning. You can also ask for one now.')}
            </Empty>
          ) : (
            data.map((summary) => (
              <a
                key={summary.id}
                href={pathOf({ view: 'summaries', id: summary.id })}
                className="row"
                aria-current={summary.id === shown || undefined}
              >
                <span className="min-w-0">
                  <span className="row-title">{summary.title}</span>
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
      <Create open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}

function SummaryView({ id }: { id: string }) {
  const client = useClient()
  const run = useRun()
  const { data: summary, error } = useData('summaries.get', { id })
  const { data: settings } = useData('settings.get')
  const [dialog, confirm] = useConfirm()
  if (error) return <Problem error={error} />
  if (!summary) return <Loading />

  const file = () => client.call('markdown.get', { summaryId: id })
  return (
    <>
      <div className="reader-tools">
        <Button
          look="quiet"
          className="back back-phone"
          onClick={() => goBack({ view: 'summaries' })}
        >
          <ArrowLeft className="size-5" /> {t('Back')}
        </Button>
        <div className="ms-auto flex items-center">
          {canListen() && (
            <Button
              look="quiet"
              onClick={() => listenToMarkdown(id, summary.title, summary.content)}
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
                run: async () => {
                  if (!(await toClipboard((await file()).content))) return
                  toast(t('Copied as Markdown'))
                },
              },
              {
                label: t('Save as Markdown file'),
                icon: <FileDown />,
                run: async () => {
                  const { path, content } = await file()
                  saveFile(path.split('/').at(-1) ?? 'summary.md', content, 'text/markdown')
                },
              },
              Boolean(settings?.markdown.vault) && {
                label: t('Open in Obsidian'),
                icon: <NotebookPen />,
                run: async () => {
                  const { path, content } = await file()
                  const target = new URLSearchParams({
                    vault: settings?.markdown.vault ?? '',
                    file: path.replace(/\.md$/, ''),
                    content,
                  })
                  openProgram(`obsidian://new?${target.toString().replace(/\+/g, '%20')}`)
                },
              },
              'line',
              {
                label: t('Delete'),
                icon: <Trash2 />,
                danger: true,
                run: async () => {
                  if (!(await confirm({ title: t('Delete this summary?'), action: t('Delete') })))
                    return
                  await run('summaries.remove', { id })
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
            <h1 className="reader-title head">{summary.title}</h1>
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
                    <li key={source.id}>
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
  const { data: ai } = useData('ai.state', {})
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

function Create({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { period, topic, change, busy, write } = useNewSummary()
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new summary begins without a topic
  useEffect(() => {
    if (open) change({ topic: '' })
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
        <Button look="solid" type="submit" disabled={busy} className={cx('justify-self-end')}>
          {busy ? <Spinner /> : <Sparkles className="size-4" />}
          {t(busy ? 'Reading the articles' : 'Write the summary')}
        </Button>
      </form>
    </Dialog>
  )
}
