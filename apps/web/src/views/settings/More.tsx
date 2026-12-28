import { useClient, useData, useRun } from '@flugpost/app/data'
import { readExport, useImport } from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { about, useSettings } from '@flugpost/app/settings'
import { canListen } from '@flugpost/app/speech'
import { FolderOpen, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import { allowFolder, fillFolder, useBrowserFolder } from '../../app/folder.ts'
import { askToNotify, useNoticeState } from '../../app/notify.ts'
import { platform } from '../../app/platform.ts'
import { isMac } from '../../app/shell.ts'
import {
  Button,
  cx,
  Field,
  pickFile,
  Switch,
  saveFile,
  useConfirm,
  useDraft,
  WebLink,
} from '../../ui/index.tsx'
import { Waiting } from '../../ui/Waiting.tsx'
import { useOpmlFiles } from '../FeedsMenu.tsx'
import { Drive } from './Drive.tsx'
import { Permission } from './Notifications.tsx'
import { Section, TimeField } from './parts.tsx'

/** A list of short words, such as topics or tags. Enter or a comma adds one. */
function Words({
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  label: string
  hint?: ReactNode
  value: string[]
  placeholder?: string
  /** Resolves with false when it could not be saved. */
  onChange: (next: string[]) => Promise<boolean>
}) {
  // A tap on an X first leaves the field, which adds what was typed there, and both have to count.
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  }, [value])
  const change = async (next: string[]) => {
    latest.current = next
    const isSaved = await onChange(next)
    if (!isSaved) latest.current = value
    return isSaved
  }
  const field = useDraft('', async (text) => {
    const words = [...latest.current]
    // "coffee" is there already with "Coffee".
    const isNew = (word: string) =>
      word && !words.some((one) => one.toLowerCase() === word.toLowerCase())
    for (const word of text.split(',').map((word) => word.trim())) if (isNew(word)) words.push(word)
    return words.length === latest.current.length || change(words)
  })
  return (
    <div className="field py-3">
      <span className="font-semibold text-[0.9375rem]">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {value.map((word) => (
          <span
            key={word}
            className="wrap-anywhere inline-flex max-w-full items-center rounded-ui bg-raised ps-3 text-[0.9375rem]"
          >
            {word}
            <button
              type="button"
              aria-label={t('Remove {name}', { name: word })}
              className="grid size-8 flex-none place-items-center"
              onClick={() => void change(latest.current.filter((entry) => entry !== word))}
            >
              <X className="size-3.5" />
            </button>
          </span>
        ))}
        <input
          className="input !w-52 max-w-full max-md:grow"
          aria-label={label}
          placeholder={placeholder}
          {...field}
          onKeyDown={(event) => {
            if ((event.key !== 'Enter' && event.key !== ',') || event.nativeEvent.isComposing)
              return
            event.preventDefault()
            // The keyboard stays open for the next one.
            field.onBlur()
          }}
        />
      </div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  )
}

export function SummarySettings() {
  const { settings, set } = useSettings()
  const notices = useNoticeState()
  if (!settings) return null
  const { digests, notifications } = settings
  const tellsHere = notifications.channels.includes('app')
  return (
    <Section
      title={t('Written on a schedule')}
      about={t(
        'They compare what the outlets say, with links to every article. Without an AI you get the most reported stories as a list.',
      )}
    >
      <Switch
        label={t('Every day')}
        checked={digests.daily}
        onChange={(daily) => void set({ digests: { daily } })}
      />
      <Switch
        label={t('Every week')}
        hint={t('On Mondays')}
        checked={digests.weekly}
        onChange={(weekly) => void set({ digests: { weekly } })}
      />
      <Switch
        label={t('Every month')}
        hint={t('On the first day')}
        checked={digests.monthly}
        onChange={(monthly) => void set({ digests: { monthly } })}
      />
      <div className="setting">
        <label htmlFor="summary-time">{t('Ready at')}</label>
        <TimeField id="summary-time" value={digests.at} onSave={(at) => set({ digests: { at } })} />
      </div>
      <Switch
        label={t('Tell me when one is ready')}
        checked={digests.notify}
        onChange={(notify) => {
          void set({ digests: { notify } })
          if (notify && tellsHere) void askToNotify()
        }}
      />
      {digests.notify && tellsHere && notices !== 'yes' && <Permission />}
      <Switch
        label={t('Show the newest one on Home')}
        hint={t('Its beginning, until there is a newer one. Only for those written by an AI.')}
        checked={digests.home}
        onChange={(home) => void set({ digests: { home } })}
      />
      <Words
        label={t('Topics')}
        hint={t('Each topic gets its own daily summary when something about it arrived.')}
        placeholder={t('Add a topic')}
        value={digests.topics}
        onChange={(topics) => set({ digests: { topics } })}
      />
    </Section>
  )
}

export function MarkdownSettings() {
  const { settings, set } = useSettings()
  const { data: me } = useData('accounts.me')
  const { data: state } = useData('markdown.state')
  const folder = useDraft(settings?.markdown.folder ?? '', (next) =>
    set({ markdown: { folder: next } }),
  )
  const vault = useDraft(settings?.markdown.vault ?? '', (next) =>
    set({ markdown: { vault: next } }),
  )
  const browserFolder = useBrowserFolder()
  if (!settings || !me) return <Waiting for={['settings.get', 'accounts.me']} />
  const { markdown } = settings
  const { kind, nameFolder, pickFolder } = platform()
  const hasDrive = me.host === 'server' && kind === 'web'
  const canSave = me.can.folder || (kind !== 'phone' && browserFolder.supported)
  const choose = async () => {
    const chosen = await pickFolder?.(t('Folder for Markdown files'))
    if (chosen) await set({ markdown: { folder: chosen } })
  }
  return (
    <>
      <Section
        title={t('Save as Markdown files')}
        about={t(
          canSave
            ? 'Bookmarks, notes and summaries become plain text files with title, source, date and tags at the top. Obsidian and other programs read them directly.'
            : kind === 'web'
              ? 'To write into a folder, open Flugpost in Chrome or Edge on a computer, at an address that starts with https://, or ask your administrator to allow a folder on the server. What you choose here counts for single files, the network drive and your connections.'
              : 'Flugpost cannot write into a folder here. What you choose counts for single files and for your connections.',
        )}
      >
        {me.can.folder && nameFolder && (
          <ChosenFolder
            label={t('Folder')}
            hint={markdown.folder ? nameFolder(markdown.folder) : t('None yet')}
            problem={state?.folderError}
            isChosen={Boolean(markdown.folder)}
            onChoose={choose}
            onStop={() => void set({ markdown: { folder: '' } })}
          />
        )}
        {me.can.folder && !nameFolder && (
          <div className="flex items-end gap-2 py-3">
            <Field
              className="flex-1"
              label={t(me.host === 'server' ? 'Folder on the server' : 'Folder')}
              hint={
                state?.folderError ? (
                  <span className="text-alert">{state.folderError}</span>
                ) : (
                  t(
                    me.host === 'server'
                      ? 'A folder inside the one that your administrator has set, for example Obsidian/News. Empty saves nothing.'
                      : 'For example a folder inside your Obsidian vault. Empty saves nothing.',
                  )
                )
              }
              spellCheck={false}
              maxLength={500}
              {...folder}
            />
            {pickFolder && (
              <Button className="mb-[1.65rem]" onClick={choose}>
                <FolderOpen className="size-4" /> {t('Choose')}
              </Button>
            )}
          </div>
        )}
        {kind !== 'desktop' && kind !== 'phone' && <BrowserFolder />}
        <Switch
          label={t('Save the whole article')}
          hint={t('Otherwise only its summary and your note')}
          checked={markdown.fullText}
          onChange={(fullText) => void set({ markdown: { fullText } })}
        />
        {(canSave || hasDrive) && (
          <Switch
            label={t('Save summaries too')}
            checked={markdown.summaries}
            onChange={(summaries) => void set({ markdown: { summaries } })}
          />
        )}
        <Words
          label={t('Tags')}
          placeholder={t('Add a tag')}
          value={markdown.tags}
          onChange={(tags) => set({ markdown: { tags } })}
        />
      </Section>
      {hasDrive && me.name && <Drive name={me.name} />}
      <Section title="Obsidian">
        <Field
          className="py-3"
          label={t('Name of your vault')}
          hint={t('Adds the button “Open in Obsidian” to every article and summary.')}
          maxLength={200}
          {...vault}
        />
      </Section>
    </>
  )
}

/** Browsers with folder access can write into a vault on this computer although the server is elsewhere. */
function BrowserFolder() {
  const client = useClient()
  const { name, problem, supported, choose, forget } = useBrowserFolder()
  if (!supported) return null
  return (
    <ChosenFolder
      label={t('Folder on this computer')}
      hint={
        name
          ? t('{name}. New files are written while Flugpost is open here.', { name })
          : t('This browser can write the files into a folder you choose.')
      }
      problem={problem?.text}
      isChosen={Boolean(name)}
      onAllow={problem?.canAllow ? () => void allowFolder(client) : undefined}
      onChoose={async () => {
        if (await choose()) await fillFolder(client)
      }}
      onStop={() => void forget()}
    />
  )
}

/** A folder that is only chosen, because nobody could type its address or read it. */
const ChosenFolder = ({
  label,
  hint,
  problem,
  isChosen,
  onAllow,
  onChoose,
  onStop,
}: {
  label: string
  hint: string
  problem?: string
  isChosen: boolean
  /** The way out of the problem, where there is one. */
  onAllow?: () => void
  onChoose: () => Promise<void>
  onStop: () => void
}) => (
  <div className="setting">
    <div className="min-w-0">
      <div className="font-semibold text-[0.9375rem]">{label}</div>
      <div className={cx('hint', problem && '!text-alert')}>{problem ?? hint}</div>
    </div>
    <span className="flex gap-2">
      {onAllow && (
        <Button small look="solid" onClick={onAllow}>
          {t('Allow')}
        </Button>
      )}
      {isChosen && (
        <Button small onClick={onStop}>
          {t('Stop')}
        </Button>
      )}
      <Button small onClick={() => void onChoose()}>
        {t(isChosen ? 'Choose another' : 'Choose')}
      </Button>
    </span>
  </div>
)

export function Data() {
  const run = useRun()
  const opml = useOpmlFiles()
  const importAll = useImport()
  const [dialog, confirm] = useConfirm()
  return (
    <>
      <Section
        title={t('Feeds')}
        about={t(
          'Bring your feeds from another reader, or take them there. All readers understand this kind of file, which is called OPML.',
        )}
      >
        <div className="flex flex-wrap gap-2 py-3">
          <Button onClick={() => void opml.load()}>{t('Import feeds')}</Button>
          <Button onClick={() => void opml.save()}>{t('Export feeds')}</Button>
        </div>
      </Section>
      <Section
        title={t('Everything')}
        about={t(
          'Feeds, folders, alerts, filters, settings, bookmarks, notes, summaries and what you have read, in one file. Keep it as a backup, or import it on another device. Connections, plugins, chats with the assistant and all keys are left out.',
        )}
      >
        <div className="flex flex-wrap gap-2 py-3">
          <Button
            onClick={async () => {
              const data = await run('data.export', {}, t('Collecting everything'))
              if (data)
                saveFile(
                  `flugpost-${new Date().toISOString().slice(0, 10)}.json`,
                  JSON.stringify(data),
                  'application/json',
                )
            }}
          >
            {t('Export everything')}
          </Button>
          <Button
            onClick={async () => {
              const text = await pickFile('.json,application/json')
              if (text === undefined) return
              const data = readExport(text)
              // Says what is wrong with the file.
              if (!data) return void run('data.import', { data })
              const yes = await confirm({
                title: t('Import this file?'),
                text: t(
                  'It is added to what is here, and what you removed since then comes back. Where both know the same thing, the newer one wins.',
                ),
                action: t('Import'),
                isSafe: true,
              })
              if (yes) await importAll(data)
            }}
          >
            {t('Import')}
          </Button>
        </div>
      </Section>
      {dialog}
    </>
  )
}

export const shortcuts: [string[], string][] = [
  [['j', 'k'], 'Next and previous article'],
  [['→', '←'], 'Next and previous while reading'],
  [['↓', '↑'], 'Through a list without opening'],
  [['Enter'], 'Open'],
  [['Esc'], 'Back to the list'],
  [['Space'], 'Scroll, then the next article'],
  [['m'], 'Mark as read or unread'],
  [['s'], 'Bookmark'],
  [['n'], 'Write a note'],
  [['o'], 'Send to'],
  [['v'], 'Open the website'],
  [['l'], 'Read aloud, pause'],
  [['+', '-'], 'Larger or smaller text'],
  [['c'], 'Compare with the original'],
  [['e'], 'What the website has changed'],
  [['w'], 'Rewrite with AI'],
  [['a'], 'Ask the assistant'],
  [['.'], 'Everything you can do with it'],
  [['/'], 'Search'],
  [['r'], 'Check for new articles'],
  [['Shift', 'A'], 'Mark all as read'],
  [['z'], 'Undo'],
  [['Shift J', 'Shift K'], 'Next and previous feed with something new'],
  [['g', 'h'], 'Go to Home'],
  [['g', 'u'], 'Go to Unread'],
  [['g', 'a'], 'Go to All articles'],
  [['g', 'b'], 'Go to Bookmarks'],
  [['g', 's'], 'Go to Summaries'],
  [['g', 'f'], 'Go to Feeds'],
  [['?'], 'This list'],
]
/** The desktop app has them besides those above. A browser knows them already. */
const windowShortcuts: typeof shortcuts = [
  [isMac ? ['Ctrl [', 'Ctrl ]'] : ['Alt ←', 'Alt →'], 'Back and forward'],
  [['Ctrl +', 'Ctrl −', 'Ctrl 0'], 'Larger, smaller, normal size'],
  [isMac ? ['⌃', '⌘', 'F'] : ['F11'], 'Full screen'],
  [['Ctrl', ','], 'Settings'],
  [['Ctrl', 'P'], 'Print'],
  [['Ctrl', 'W'], 'Close the window'],
  [['Ctrl', 'Q'], 'Quit'],
]

export const Shortcuts = () => (
  <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-x-10 gap-y-2.5">
    {[
      ...shortcuts.filter(([[key]]) => key !== 'l' || canListen()),
      ...(platform().computer ? windowShortcuts : []),
    ].map(([keys, text]) => (
      <div key={text} className="flex items-center justify-between gap-4">
        <dt>{t(text)}</dt>
        <dd className="flex gap-1">
          {keys.map((key) => (
            <kbd key={key} className="kbd">
              {isMac ? key.replace('Ctrl', '⌘') : key}
            </kbd>
          ))}
        </dd>
      </div>
    ))}
  </dl>
)

export function About() {
  return (
    <>
      <Section
        title={`Flugpost ${about.version}`}
        about={t(
          'Your news by airmail. An open-source reader for feeds, with AI only where you want it.',
        )}
      >
        <p className="py-3">
          <WebLink href={about.source}>{t('Source code and help')}</WebLink>
        </p>
      </Section>
      {matchMedia('(any-pointer: fine)').matches && (
        <Section title={t('Keyboard')}>
          <div className="py-3">
            <Shortcuts />
          </div>
        </Section>
      )}
      <Section title={t('Photos')}>
        <ul className="grid gap-1.5 py-3 text-[0.9375rem]">
          {about.photos.map(({ where, who, license, link }) => (
            <li key={where}>
              {where}: {who}, <WebLink href={link}>{license}</WebLink>
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}
