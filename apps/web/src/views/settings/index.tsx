import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import type { ComponentType } from 'react'
import { goBack, pathOf } from '../../app/router.ts'
import { Button, cx } from '../../ui/index.tsx'
import { Ai } from './Ai.tsx'
import { Appearance } from './Appearance.tsx'
import { Connections } from './Connections.tsx'
import { About, Data, MarkdownSettings, SummarySettings, SyncSettings } from './More.tsx'
import { Notifications } from './Notifications.tsx'
import { People } from './People.tsx'
import { Plugins } from './Plugins.tsx'
import { Reading } from './Reading.tsx'
import { Rules } from './Rules.tsx'

const Filters = () => (
  <>
    <Rules kind="mute" />
    <Rules kind="save" />
  </>
)

export function SettingsView({ id }: { id?: string }) {
  const { data: me } = useData('accounts.me')
  const onServer = me?.host === 'server'
  const sections: [string, string, ComponentType][] = [
    ['appearance', 'Appearance', Appearance],
    ['reading', 'Reading', Reading],
    ['notifications', 'Notifications', Notifications],
    ['filters', 'Filters', Filters],
    ['summaries', 'Summaries', SummarySettings],
    ['ai', 'AI', Ai],
    ['connections', 'Connections', Connections],
    ['markdown', 'Markdown and Obsidian', MarkdownSettings],
    ['sync', onServer ? 'Devices and account' : 'Sync', SyncSettings],
    ...(onServer && me.role === 'owner'
      ? ([['people', 'People and groups', People]] as [string, string, ComponentType][])
      : []),
    ['plugins', 'Plugins', Plugins],
    ['data', 'Import and export', Data],
    ['about', 'About', About],
  ]
  const open = sections.find(([name]) => name === id)
  const [current, title, Body] = open ?? (sections[0] as [string, string, ComponentType])
  return (
    <div className="split settings" data-open={Boolean(open)}>
      <section className="pane list" aria-label={t('Settings')}>
        <header className="pane-head">
          <h1 className="head text-lg">{t('Settings')}</h1>
        </header>
        <nav className="pane-scroll p-2.5" aria-label={t('Settings')}>
          {sections.map(([name, label]) => (
            <a
              key={name}
              href={pathOf({ view: 'settings', id: name })}
              aria-current={name === current ? 'page' : undefined}
              className={cx('tree-row !min-h-11 px-3', !open && 'settings-first')}
            >
              {t(label)}
              <ChevronRight className="ms-auto size-4 opacity-50 md:hidden" />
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
            <h1 className="head text-3xl">{t(title)}</h1>
            <Body />
          </div>
        </div>
      </div>
    </div>
  )
}
