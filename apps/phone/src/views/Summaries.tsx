import { useAiTrouble } from '@flugpost/app/ai'
import { useData, useRun } from '@flugpost/app/data'
import { longTime, plural, t } from '@flugpost/app/language'
import { listenToMarkdown } from '@flugpost/app/speech'
import {
  factsOf,
  lengths,
  type SummaryFilter,
  summaryFilters,
  summaryNames,
  useNewSummary,
} from '@flugpost/app/summaries'
import type { Summary } from '@flugpost/core'
import {
  ChevronDown,
  ChevronUp,
  Ellipsis,
  FileDown,
  FileText,
  NotebookPen,
  Plus,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide'
import { useState } from 'react'
import { copy } from '../reading/actions.ts'
import { AiText } from '../reading/Content.tsx'
import { useFiles } from '../reading/files.ts'
import { goBack, navigate } from '../router.ts'
import { Page } from '../ui/form.tsx'
import {
  Button,
  Empty,
  Field,
  Icon,
  IconButton,
  Loading,
  Problem,
  Segments,
  Tap,
} from '../ui/index.tsx'
import { ask, closeSheet, type Item, openSheet } from '../ui/sheet.tsx'

export const Summaries = ({ id }: { id?: string }) => (id ? <SummaryPage id={id} /> : <List />)

const write = () => openSheet({ title: t('New summary'), body: <Create /> })

function List() {
  const [filter, setFilter] = useState<SummaryFilter>('every')
  const kind = filter === 'every' ? undefined : filter
  const trouble = useAiTrouble()
  const { data, error, refetch } = useData('summaries.list', { kind }, { keep: true })
  return (
    <Page
      title={t('Summaries')}
      actions={
        <IconButton icon={Plus} color="onScene" size={24} label={t('New summary')} onTap={write} />
      }
    >
      <view className="border-line border-b px-5 py-2.5">
        <Segments value={filter} options={summaryFilters()} onChange={setFilter} />
      </view>
      {trouble ? (
        <text className="border-line border-b px-5 py-3 text-alert text-base leading-normal">
          {trouble}
        </text>
      ) : null}
      {error ? <Problem error={error} retry={() => void refetch()} /> : null}
      {!data && !error ? <Loading /> : null}
      {data?.length === 0 ? (
        <Empty
          title={t('No summaries yet')}
          text={t('A daily summary is written every morning. You can also ask for one now.')}
        >
          <Button look="solid" onTap={write}>
            {t('Write the first one')}
          </Button>
        </Empty>
      ) : null}
      {data?.map((summary) => (
        <Tap
          key={summary.id}
          role="link"
          onTap={() => navigate({ view: 'summaries', id: summary.id })}
          className="ml-5 flex flex-col gap-1.5 border-line border-b py-4 pr-5"
        >
          <text className="font-strong text-ink text-lg leading-snug">{summary.title}</text>
          <text className="text-muted text-sm leading-snug">
            {factsOf(summary).join('\u00A0\u00A0 ')}
          </text>
        </Tap>
      ))}
    </Page>
  )
}

function SummaryPage({ id }: { id: string }) {
  const { data: summary, error } = useData('summaries.get', { id })
  const { data: settings } = useData('settings.get')
  const run = useRun()
  const files = useFiles({ summaryId: id })
  const [sources, setSources] = useState(false)
  const vault = settings?.markdown.vault

  const more = () => {
    const items: (Item | false)[] = [
      { label: t('Copy as Markdown'), icon: FileText, run: () => void files.copy() },
      { label: t('Save as Markdown file'), icon: FileDown, run: () => void files.save() },
      Boolean(vault) && {
        label: t('Open in Obsidian'),
        icon: NotebookPen,
        run: () => void files.openInObsidian(vault ?? ''),
      },
      'line',
      {
        label: t('Delete'),
        icon: Trash2,
        danger: true,
        run: () =>
          ask(t('Delete this summary?'), t('It is gone on all your devices.'), {
            label: t('Delete'),
            danger: true,
            async run() {
              goBack()
              await run('summaries.remove', { id })
            },
          }),
      },
    ]
    openSheet({ items: items.filter((item) => item !== false) })
  }

  return (
    <Page
      title={summary ? (summary.topic ?? t(summaryNames[summary.kind])) : t('Summary')}
      actions={
        summary ? (
          <>
            <IconButton
              icon={Volume2}
              color="onScene"
              label={t('Read aloud')}
              onTap={() => listenToMarkdown(id, summary.title, summary.content)}
            />
            <IconButton icon={Ellipsis} color="onScene" label={t('More')} onTap={more} />
          </>
        ) : null
      }
    >
      {error ? <Problem error={error} /> : null}
      {!summary && !error ? <Loading /> : null}
      {summary ? (
        <view className="flex flex-col px-5 pt-6">
          <text
            className="font-head text-3xl text-ink leading-head tracking-head"
            accessibility-traits="header"
          >
            {summary.title}
          </text>
          <text className="mt-3 text-muted text-sm leading-snug">
            {factsOf(summary).join('\u00A0\u00A0 ')}
          </text>
          <WrittenBy summary={summary} />
          <view className="mt-7">
            <AiText text={summary.content} sources={summary.sources} />
          </view>
          {summary.sources.length > 0 ? (
            <view className="mt-10 flex flex-col border-line border-t">
              <Tap
                onTap={() => setSources(!sources)}
                className="flex flex-row items-center gap-3 py-4"
              >
                <text className="flex-1 font-strong text-base text-ink">
                  {plural(summary.sources.length, '{n} source', '{n} sources')}
                </text>
                <Icon icon={sources ? ChevronUp : ChevronDown} color="muted" size={18} />
              </Tap>
              {sources
                ? summary.sources.map((source) => (
                    <Tap
                      key={source.id}
                      role="link"
                      onTap={() => navigate({ view: 'summaries', id, article: source.id })}
                      className="flex flex-col gap-0.5 border-line border-t py-2.5"
                    >
                      <text className="text-muted text-xs">{source.outlet}</text>
                      <text className="text-base text-ink leading-snug">{source.title}</text>
                    </Tap>
                  ))
                : null}
            </view>
          ) : null}
        </view>
      ) : null}
    </Page>
  )
}

/** Who wrote it, and with which words the AI was asked. */
function WrittenBy({ summary }: { summary: Summary }) {
  const { data: ai } = useData('ai.state', {})
  const [open, setOpen] = useState(false)
  const { model, prompt } = summary
  if (!model)
    return (
      <Tap
        role="link"
        onTap={() => navigate({ view: 'settings', id: 'ai' })}
        className="mt-4 rounded-ui border border-line px-4 py-3"
      >
        <text className="text-muted text-sm leading-snug">
          {`${t('Put together without AI.')} `}
          <text className="text-accent">
            {ai?.ready.chat
              ? t('The AI settings say why')
              : t('Connect an AI for written summaries')}
          </text>
        </text>
      </Tap>
    )
  return (
    <view className="mt-4 flex flex-col rounded-ui bg-ai-soft">
      <Tap onTap={() => setOpen(!open)} className="flex flex-row items-center gap-3 px-4 py-3">
        <view className="flex min-w-0 flex-1 flex-col gap-0.5">
          <text className="font-strong text-ai text-sm">{t('Written by AI')}</text>
          <text className="text-muted text-sm">{`${model}, ${longTime(summary.createdAt)}`}</text>
        </view>
        <Icon icon={open ? ChevronUp : ChevronDown} color="ai" size={18} />
      </Tap>
      {open && prompt ? (
        <view className="flex flex-col gap-2 px-4 pb-4">
          <text className="font-strong text-ink text-sm">{t('What the AI was asked')}</text>
          <text className="text-ink text-sm leading-normal" text-maxline="40">
            {prompt}
          </text>
          <Tap onTap={() => copy(prompt, t('Copied'))} className="py-1">
            <text className="text-ai text-sm underline">{t('Copy all of it')}</text>
          </Tap>
        </view>
      ) : null}
    </view>
  )
}

function Create() {
  const { period, topic, change, busy, write } = useNewSummary()
  return (
    <view className="flex flex-col gap-5 px-5 pt-2 pb-2">
      <Segments value={period} options={lengths()} onChange={(period) => change({ period })} />
      <Field
        label={t('Topic')}
        placeholder={t('Everything')}
        hint={t('For example night trains, Linux or the name of a company')}
        value={topic}
        onChange={(topic) => change({ topic })}
      />
      <Button
        look="solid"
        icon={Sparkles}
        busy={busy}
        onTap={async () => {
          const id = await write()
          if (!id) return
          closeSheet()
          navigate({ view: 'summaries', id })
        }}
      >
        {busy ? t('Reading the articles') : t('Write the summary')}
      </Button>
    </view>
  )
}
