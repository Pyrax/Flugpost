import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { useSettings } from '@flugpost/app/settings'
import { FolderOpen } from 'lucide'
import { folderName, pickFolder } from '../../files.ts'
import { SavedField, Words } from '../../ui/form.tsx'
import { Button, Group, Loading, Toggle } from '../../ui/index.tsx'

export function MarkdownSettings() {
  const { settings, set } = useSettings()
  const { data: state } = useData('markdown.state')
  if (!settings) return <Loading />
  const { markdown } = settings
  const choose = async () => {
    const folder = await pickFolder()
    if (folder) await set({ markdown: { folder } })
  }
  return (
    <>
      <Group
        title={t('Save as Markdown files')}
        about={t(
          'Bookmarks, notes and summaries become plain files with title, source, date and tags at the top. Obsidian and other programs read them directly.',
        )}
      >
        <view className="flex flex-col gap-3 py-3">
          {markdown.folder ? (
            <view className="flex flex-col gap-1">
              <text className="text-muted text-sm">{t('Folder')}</text>
              <text className="font-strong text-base text-ink leading-snug">
                {folderName(markdown.folder)}
              </text>
              {state?.folderError ? (
                <text className="text-alert text-sm leading-snug">{state.folderError}</text>
              ) : null}
            </view>
          ) : null}
          <view className="flex flex-row gap-3">
            <Button
              look={markdown.folder ? 'line' : 'solid'}
              icon={FolderOpen}
              onTap={() => void choose()}
            >
              {markdown.folder ? t('Choose another') : t('Choose a folder')}
            </Button>
            {markdown.folder ? (
              <Button onTap={() => void set({ markdown: { folder: '' } })}>{t('Stop')}</Button>
            ) : null}
          </view>
        </view>
        <Toggle
          title={t('Save the whole article')}
          about={t('Otherwise only its summary and your note')}
          on={markdown.fullText}
          onChange={(fullText) => void set({ markdown: { fullText } })}
        />
        <Toggle
          title={t('Save summaries too')}
          on={markdown.summaries}
          onChange={(summaries) => void set({ markdown: { summaries } })}
        />
        <Words
          label={t('Tags')}
          placeholder={t('Add a tag')}
          value={markdown.tags}
          onChange={(tags) => void set({ markdown: { tags } })}
        />
      </Group>
      <Group title="Obsidian">
        <view className="pt-2">
          <SavedField
            label={t('Name of your vault')}
            hint={t('Adds an "Open in Obsidian" button to every article and summary.')}
            value={markdown.vault}
            onSave={(vault) => void set({ markdown: { vault } })}
          />
        </view>
      </Group>
      <Group
        title={t('Other programs')}
        about={t(
          'Every saved item can also be sent to an address as JSON with its Markdown, for example to n8n or a script.',
        )}
      >
        <view className="pt-2">
          <SavedField
            label={t('Webhook')}
            placeholder="https://"
            problem={state?.webhookError ?? undefined}
            value={markdown.webhook}
            onSave={(webhook) => void set({ markdown: { webhook } })}
          />
        </view>
      </Group>
    </>
  )
}
