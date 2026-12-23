import { useClient, useData, useRun } from '@flugpost/app/data'
import { fullDate, longTime, plural, shortTime, t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Summary, SummaryKind } from '@flugpost/core'
import {
  ArrowLeft,
  Ellipsis,
  FileDown,
  FileText,
  NotebookPen,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { goBack, navigate, pathOf } from '../app/router.ts'
import { play } from '../app/sound.ts'
import { AiText } from '../reading/Content.tsx'
import {
  Button,
  cx,
  Dialog,
  Empty,
  Field,
  Loading,
  Menu,
  Problem,
  Segments,
  Spinner,
  saveFile,
  useConfirm,
} from '../ui/index.tsx'

const names: Record<SummaryKind, string> = {
  visit: 'Briefing',
  day: 'Day',
  week: 'Week',
  month: 'Month',
  topic: 'Topic',
}
type Filter = 'every' | Exclude<SummaryKind, 'visit'>

/** The period a summary covers, such as Wednesday 23 December, or 17 Dec to 23 Dec. */
export function period({ kind, startsAt, endsAt }: Summary): string {
  const days = (endsAt - startsAt) / 86_400_000
  return kind === 'day' || days <= 1.5
    ? fullDate(endsAt - 60_000)
    : t('{from} to {to}', { from: shortTime(startsAt, 0), to: shortTime(endsAt - 60_000, 0) })
}

export function Summaries({ id }: { id?: string }) {
  const [filter, setFilter] = useState<Filter>('every')
  const [creating, setCreating] = useState(false)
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
          <Segments<Filter>
            label={t('Which summaries')}
            value={filter}
            options={[
              ['every', t('All')],
              ['day', t('Day')],
              ['week', t('Week')],
              ['month', t('Month')],
              ['topic', t('Topic')],
            ]}
            onChange={setFilter}
            className="segments-small"
          />
        </div>
        <div className="pane-scroll">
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
                  <span className="row-title block">{summary.title}</span>
                  <span className="meta">
                    <span>{summary.topic ?? t(names[summary.kind])}</span>
                    <span>{period(summary)}</span>
                    <span>{plural(summary.articles, '{n} article', '{n} articles')}</span>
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
        <div className="ms-auto">
          <Menu
            label={t('More')}
            trigger={<Ellipsis className="size-5" />}
            items={[
              {
                label: t('Copy as Markdown'),
                icon: <FileText />,
                run: async () => {
                  await navigator.clipboard.writeText((await file()).content)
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
                  location.href = `obsidian://new?${target.toString().replace(/\+/g, '%20')}`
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
              <span>{period(summary)}</span>
              <span>
                {plural(summary.articles, '{n} article', '{n} articles')},{' '}
                {plural(
                  new Set(summary.sources.map(({ outlet }) => outlet)).size,
                  '{n} outlet',
                  '{n} outlets',
                )}
              </span>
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
  if (!summary.model)
    return (
      <p className="change text-muted">
        {t('Put together without AI.')}{' '}
        <a className="link" href={pathOf({ view: 'settings', id: 'ai' })}>
          {t('Connect an AI for written summaries')}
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
  const run = useRun()
  const [length, setLength] = useState<'day' | 'week' | 'month'>('day')
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setTopic('')
  }, [open])
  return (
    <Dialog title={t('New summary')} open={open} onClose={onClose}>
      <form
        className="grid gap-5"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          const summary = await run('summaries.create', {
            period: length,
            topic: topic || undefined,
          })
          setBusy(false)
          if (!summary) return
          play('news')
          onClose()
          navigate({ view: 'summaries', id: summary.id })
        }}
      >
        <div className="grid justify-items-start gap-2">
          <span className="font-semibold text-[0.9375rem]">{t('Time')}</span>
          <Segments
            label={t('Time')}
            value={length}
            options={[
              ['day', t('Last day')],
              ['week', t('Last week')],
              ['month', t('Last month')],
            ]}
            onChange={setLength}
          />
        </div>
        <Field
          label={t('Topic')}
          placeholder={t('Everything')}
          hint={t('For example night trains, Linux or the name of a company')}
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
        />
        <Button look="solid" type="submit" disabled={busy} className={cx('justify-self-end')}>
          {busy ? <Spinner /> : <Sparkles className="size-4" />}
          {t(busy ? 'Reading the articles' : 'Write the summary')}
        </Button>
      </form>
    </Dialog>
  )
}
