import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import type { ComponentType } from 'react'
import { platform } from '../../app/platform.ts'
import { goBack, pathOf } from '../../app/router.ts'
import { usePageTitle } from '../../app/title.ts'
import { Button, cx } from '../../ui/index.tsx'
import { Waiting } from '../../ui/Waiting.tsx'
import { Ai } from './Ai.tsx'
import { Appearance } from './Appearance.tsx'
import { Connections } from './Connections.tsx'
import { Devices } from './Devices.tsx'
import { About, Data, MarkdownSettings, SummarySettings } from './More.tsx'
import { Notifications } from './Notifications.tsx'
import { People } from './People.tsx'
import { Plugins } from './Plugins.tsx'
import { Reading } from './Reading.tsx'
import { Rules } from './Rules.tsx'
import { SyncPlace } from './Sync.tsx'

type Page = [id: string, title: string, Body: ComponentType]

/** Where the word alone does not say what is there. */
const hints: Record<string, string> = {
  Sync: 'The same feeds on all your devices',
  Connections: 'Notion, Todoist, Telegram and others',
  'Markdown and Obsidian': 'Bookmarks and notes as files',
  Plugins: 'Extras to add',
  Demo: 'What the full app does, and how to reset the demo',
}
/** Pages that begin a new group in the list: what is read, where it is kept and what it works with. */
const groups = new Set(['sync', 'connections'])

const Filters = () => (
  <>
    <Rules kind="mute" />
    <Rules kind="save" />
  </>
)

function Sync() {
  const { data: me } = useData('accounts.me')
  if (!me) return <Waiting for={['accounts.me']} />
  return me.host === 'server' ? <Devices /> : <SyncPlace />
}

export function SettingsView({ id }: { id?: string }) {
  const { data: me } = useData('accounts.me')
  const onServer = me?.host === 'server'
  const { page: own, Note } = platform()
  const sections: Page[] = [
    ['appearance', 'Appearance', Appearance],
    ['reading', 'Reading', Reading],
    ['notifications', 'Notifications and alerts', Notifications],
    ['filters', 'Muting and filters', Filters],
    ['summaries', 'Summaries', SummarySettings],
    ['ai', 'AI', Ai],
    ['sync', onServer ? 'Devices and account' : 'Sync', Sync],
    ...(onServer && me.role === 'owner'
      ? [['people', 'People and groups', People] satisfies Page]
      : []),
    ['data', 'Import and export', Data],
    ['connections', 'Connections', Connections],
    ['markdown', 'Markdown and Obsidian', MarkdownSettings],
    ['plugins', 'Plugins', Plugins],
    ['about', 'About', About],
    ...(own ? [own] : []),
  ]
  const open = sections.find(([name]) => name === id)
  const [current, title, Body] = open ?? (sections[0] as Page)
  usePageTitle(open ? `${t(title)} · ${t('Settings')}` : t('Settings'))
  return (
    <div className="split settings" data-open={Boolean(open)}>
      <section className="pane list" aria-label={t('Settings')}>
        <header className="pane-head">
          <h1 tabIndex={open ? undefined : -1} className="head text-lg outline-none">
            {t('Settings')}
          </h1>
        </header>
        <nav className="pane-scroll p-2.5" aria-label={t('Settings')}>
          {sections.map(([name, label]) => (
            <a
              key={name}
              href={pathOf({ view: 'settings', id: name })}
              aria-current={name === current ? 'page' : undefined}
              className={cx(
                'tree-row !min-h-11 px-2.5 max-md:py-1.5',
                !open && 'settings-first',
                groups.has(name) &&
                  'relative mt-4 before:absolute before:inset-x-2.5 before:-top-2 before:border-line before:border-t',
              )}
            >
              <span>
                {t(label)}
                {hints[label] && (
                  <span className="block font-normal text-muted text-sm md:hidden">
                    {t(hints[label])}
                  </span>
                )}
              </span>
              <ChevronRight className="ms-auto size-4 flex-none opacity-50 md:hidden" />
            </a>
          ))}
        </nav>
      </section>
      <div className="pane article">
        <div className="reader-tools phone-only">
          <Button
            look="quiet"
            className="back back-phone"
            onClick={() => goBack({ view: 'settings' })}
          >
            <ArrowLeft className="size-5" /> {t('Settings')}
          </Button>
        </div>
        <div className="pane-scroll" key={current}>
          <div className="settings-body">
            <h1 tabIndex={open ? -1 : undefined} className="head text-3xl outline-none">
              {t(title)}
            </h1>
            {Note && <Note page={current} />}
            <Body />
          </div>
        </div>
      </div>
    </div>
  )
}
