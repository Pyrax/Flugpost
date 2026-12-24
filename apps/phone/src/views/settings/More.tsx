import { useRun } from '@flugpost/app/data'
import { imported, readExport } from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { about } from '@flugpost/app/settings'
import { toast } from '@flugpost/app/toast'
import { pickText, saveText, useOpmlFiles } from '../../files.ts'
import { openLink } from '../../reading/actions.ts'
import { Button, Group, Line } from '../../ui/index.tsx'
import { ask } from '../../ui/sheet.tsx'

export function Data() {
  const run = useRun()
  const opml = useOpmlFiles()
  const save = async () => {
    const data = await run('data.export', {})
    if (data)
      saveText(`flugpost-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data))
  }
  const load = async () => {
    const text = await pickText()
    if (!text) return
    const data = readExport(text)
    // Says what is wrong with the file.
    if (!data) return void run('data.import', { data })
    ask(
      t('Import this file?'),
      t(
        'It is added to what is here, and what you removed since then comes back. Where both know the same thing, the newer one wins.',
      ),
      {
        label: t('Import'),
        async run() {
          const result = await run('data.import', { data })
          if (result) toast(imported(result))
        },
      },
    )
  }
  return (
    <>
      <Group title={t('Feeds')} about={t('OPML is the format that every feed reader understands.')}>
        <view className="flex flex-col gap-3 pt-3">
          <Button onTap={() => void opml.load()}>{t('Import feeds')}</Button>
          <Button onTap={() => void opml.save()}>{t('Export feeds')}</Button>
        </view>
      </Group>
      <Group
        title={t('Everything')}
        about={t(
          'Feeds, folders, rules, settings, bookmarks, notes and what you have read, in one file. Connections, plugins and all keys are left out.',
        )}
      >
        <view className="flex flex-col gap-3 pt-3">
          <Button onTap={() => void save()}>{t('Export everything')}</Button>
          <Button onTap={() => void load()}>{t('Import')}</Button>
        </view>
      </Group>
    </>
  )
}

export const About = () => (
  <>
    <Group
      title={`Flugpost ${about.version}`}
      about={t(
        'Your news by airmail. An open-source reader for feeds, with AI only where you want it.',
      )}
    >
      <Line title={t('Source code and help')} arrow onTap={() => openLink(about.source)} />
    </Group>
    <Group title={t('Photos')}>
      {about.photos.map(({ where, who, license, link }) => (
        <Line key={where} title={where} about={`${who}, ${license}`} onTap={() => openLink(link)} />
      ))}
    </Group>
  </>
)
