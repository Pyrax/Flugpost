import { t } from '@flugpost/app/language'
import type { RuleKind } from '@flugpost/app/rules'
import type { AiRole } from '@flugpost/core'
import {
  Bell,
  BookOpen,
  FileText,
  Filter,
  type IconNode,
  Import,
  Info,
  Palette,
  RefreshCw,
  ScrollText,
  Send,
  Sparkles,
} from 'lucide'
import type { ComponentType } from 'react'
import { navigate } from '../router.ts'
import { Page } from '../ui/form.tsx'
import { Line } from '../ui/index.tsx'
import { Ai, ConnectAi, PickModel } from './settings/Ai.tsx'
import { Appearance } from './settings/Appearance.tsx'
import { Connections, ConnectService } from './settings/Connections.tsx'
import { MarkdownSettings } from './settings/Markdown.tsx'
import { About, Data } from './settings/More.tsx'
import { Notifications } from './settings/Notifications.tsx'
import { Reading } from './settings/Reading.tsx'
import { EditRule, Filters } from './settings/Rules.tsx'
import { SummarySettings } from './settings/Summaries.tsx'
import { ConnectSync, SyncSettings } from './settings/Sync.tsx'

const sections: Record<string, { title: string; icon: IconNode; Body: ComponentType }> = {
  appearance: { title: 'Appearance', icon: Palette, Body: Appearance },
  reading: { title: 'Reading', icon: BookOpen, Body: Reading },
  notifications: { title: 'Notifications', icon: Bell, Body: Notifications },
  filters: { title: 'Filters', icon: Filter, Body: Filters },
  summaries: { title: 'Summaries', icon: ScrollText, Body: SummarySettings },
  ai: { title: 'AI', icon: Sparkles, Body: Ai },
  connections: { title: 'Connections', icon: Send, Body: Connections },
  markdown: { title: 'Markdown and Obsidian', icon: FileText, Body: MarkdownSettings },
  sync: { title: 'Sync', icon: RefreshCw, Body: SyncSettings },
  data: { title: 'Import and export', icon: Import, Body: Data },
  about: { title: 'About', icon: Info, Body: About },
}

/** The list of all settings, or one page of them. Pages below a page have more words, such as "rule alert". */
export function Settings({ id = '' }: { id?: string }) {
  const [name = '', first, second] = id.split(' ')
  if (name === 'rule') return <EditRule kind={first as RuleKind} id={second} />
  if (name === 'link' && first) return <ConnectService service={first} connection={second} />
  if (name === 'connect') return <ConnectAi provider={first} />
  if (name === 'model') return <PickModel role={first as AiRole} />
  if (name === 'sync' && first) return <ConnectSync kind={first as 'server'} />
  const section = sections[name]
  if (section)
    return (
      <Page title={t(section.title)}>
        <section.Body />
      </Page>
    )
  return (
    <Page title={t('Settings')}>
      <view className="flex flex-col px-5 pt-2">
        {Object.entries(sections).map(([name, { title, icon }]) => (
          <Line
            key={name}
            title={t(title)}
            icon={icon}
            arrow
            onTap={() => navigate({ view: 'settings', id: name })}
          />
        ))}
        <text className="mt-5 text-muted text-sm leading-snug">
          {t('Plugins work in the browser and in the desktop app.')}
        </text>
      </view>
    </Page>
  )
}
