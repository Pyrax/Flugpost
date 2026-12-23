import { answerOf, fromAnswer, useAiChoices } from '@flugpost/app/ai'
import { useData, useRun } from '@flugpost/app/data'
import { useUnsubscribe } from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import type { AiChoices, Feed, Folder } from '@flugpost/core'
import { useState } from 'react'
import { copy } from '../reading/actions.ts'
import { goBack } from '../router.ts'
import { Choice, Page, SavedField } from '../ui/form.tsx'
import { Button, Field, Group, Line, Loading, Toggle } from '../ui/index.tsx'

/** What AI does in one feed or folder. An empty choice takes the setting from above. */
function AiOptions({
  value,
  onChange,
}: {
  value: AiChoices
  onChange: (patch: AiChoices) => void
}) {
  const options = useAiChoices()
  if (!options) return null
  return (
    <Group title={t('AI')}>
      <Choice
        title={t('Rewrite titles')}
        value={value.titles ?? ''}
        options={options.titles}
        onChange={(next) => onChange({ titles: (next || null) as AiChoices['titles'] })}
      />
      <Choice
        title={t('Write summaries')}
        value={answerOf(value.summaries)}
        options={options.summaries}
        onChange={(next) => onChange({ summaries: fromAnswer(next) })}
      />
      <view className="flex flex-col gap-4 pt-4">
        <SavedField
          label={t('Rewrite other languages into')}
          placeholder={options.language || t('Never')}
          value={value.language ?? ''}
          onSave={(next) => onChange({ language: next || null })}
        />
        <SavedField
          label={t('Extra instructions')}
          placeholder={t('For example: Always name the version number.')}
          lines={3}
          value={value.instructions ?? ''}
          onSave={(next) => onChange({ instructions: next || null })}
        />
      </view>
    </Group>
  )
}

export function EditFeed({ id }: { id: string }) {
  const { data } = useData('feeds.list')
  const run = useRun()
  const unsubscribe = useUnsubscribe()
  const feed = data?.feeds.find((entry) => entry.id === id)
  if (!data || !feed) return <Page title="">{data ? null : <Loading />}</Page>
  const set = (options: Feed['options']) => void run('feeds.update', { id, options })
  return (
    <Page title={feed.title}>
      <Group>
        <SavedField
          label={t('Name')}
          hint={t('Empty brings back the name of the publisher.')}
          value={feed.title}
          onSave={(title) => void run('feeds.update', { id, title })}
        />
        <view className="h-2" />
        <Choice
          title={t('Folder')}
          value={feed.folderId ?? ''}
          options={[
            ['', t('No folder')],
            ...data.folders.map(({ id, name }): [string, string] => [id, name]),
          ]}
          onChange={(folderId) => void run('feeds.update', { id, folderId: folderId || null })}
        />
        <Toggle
          title={t('Always load whole articles')}
          about={t('Not only when the feed sends a teaser')}
          on={feed.options.fullText ?? false}
          onChange={(fullText) => set({ fullText })}
        />
        <Toggle
          title={t('Include in notifications')}
          on={feed.options.notify ?? true}
          onChange={(notify) => set({ notify })}
        />
        <Line
          title={t('Copy the address')}
          about={feed.url}
          onTap={() => copy(feed.url, t('Address copied'))}
        />
      </Group>
      <AiOptions value={feed.options.ai ?? {}} onChange={(ai) => set({ ai })} />
      {feed.groupId ? null : (
        <view className="px-5 pt-8">
          <Button
            look="danger"
            onTap={() => {
              goBack()
              void unsubscribe(feed)
            }}
          >
            {t('Unsubscribe')}
          </Button>
        </view>
      )}
    </Page>
  )
}

export function EditFolder({ id }: { id?: string }) {
  const { data } = useData('feeds.list')
  const run = useRun()
  const folder = data?.folders.find((entry) => entry.id === id)
  const [name, setName] = useState('')
  if (!id)
    return (
      <Page title={t('New folder')}>
        <view className="flex flex-col gap-4 px-5 pt-7">
          <Field label={t('Name')} value={name} onChange={setName} autoFocus />
          <Button
            look="solid"
            disabled={!name.trim()}
            onTap={async () => {
              if ((await run('folders.add', { name })) !== false) goBack()
            }}
          >
            {t('Create')}
          </Button>
        </view>
      </Page>
    )
  if (!folder) return <Page title="" />
  const set = (options: Folder['options']) => void run('folders.update', { id, options })
  return (
    <Page title={folder.name}>
      <Group>
        <SavedField
          label={t('Name')}
          value={folder.name}
          onSave={(name) => name.trim() && void run('folders.update', { id, name })}
        />
        <view className="h-2" />
        <Toggle
          title={t('Include in notifications')}
          on={folder.options.notify ?? true}
          onChange={(notify) => set({ notify })}
        />
      </Group>
      <AiOptions value={folder.options.ai ?? {}} onChange={(ai) => set({ ai })} />
    </Page>
  )
}
