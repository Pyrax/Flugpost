import type { AiRole, Output } from '@flugpost/core'
import { useState } from 'react'
import { messageOf, useClient, useData, useRun } from './data.ts'
import { play } from './feedback.ts'
import { number, t } from './language.ts'
import { choices } from './settings.ts'
import { toast } from './toast.ts'

export type AiState = Output<'ai.state'>
export type Provider = AiState['providers'][number]

/** Where articles go when this service is used. Shown wherever a service is chosen. */
export const privacyTexts: Record<Provider['privacy'], string> = {
  device: 'Stays on this phone',
  local: 'Stays on your own computer',
  account: 'Goes to your own account',
  cloud: 'Articles and questions go to the provider',
  training: 'The provider may learn from it',
}

export const aiRoles: { role: AiRole; name: string; hint: string }[] = [
  {
    role: 'texts',
    name: 'Titles and rewriting',
    hint: 'Used often. A small, cheap model is enough.',
  },
  { role: 'chat', name: 'Assistant and summaries', hint: 'Used rarely. A strong model pays off.' },
  {
    role: 'decisions',
    name: 'Quick decisions',
    hint: 'Yes or no questions for alerts and clickbait. Decision models cost a fraction of the others.',
  },
]

/** The model that works for a role right now, or "Off". */
export function modelOf(state: AiState, role: AiRole, shared: boolean): string {
  const modelFor = (role: AiRole) =>
    (shared ? undefined : state.own.roles[role]) ?? state.shared.roles[role]
  const now = modelFor(role)
  // Without a model of their own, these questions go to the one for titles.
  if (!now && role === 'decisions' && modelFor('texts')) return t('The same as for titles')
  if (!now) return t('Off')
  const all = [...state.own.connections, ...state.shared.connections]
  const name = all.find(({ id }) => id === now.connection)?.name ?? ''
  return now.model ? `${name}: ${now.model}` : name
}

/** Chooses the connection and the model for a role. */
export function useModelChoice(role: AiRole, state: AiState, shared: boolean) {
  const run = useRun()
  const { roles, connections: all } = shared ? state.shared : state.own
  // The AI of a phone is too small to be the assistant.
  const connections = all.filter(({ isDevice }) => !isDevice || role !== 'chat')
  const [connection, setConnection] = useState(roles[role]?.connection ?? connections[0]?.id ?? '')
  const [model, setModel] = useState(roles[role]?.model ?? '')
  /** It has only one. */
  const isDevice = connections.find(({ id }) => id === connection)?.isDevice
  const { data, error, isFetching } = useData(
    'ai.models',
    { id: connection, shared },
    { enabled: Boolean(connection) && !isDevice },
  )
  const assign = async (next?: string) =>
    (await run('ai.assign', { role, connection: next, model, shared })) !== false
  return {
    connections,
    connection,
    setConnection(next: string) {
      setConnection(next)
      setModel('')
    },
    model,
    setModel,
    hasModels: !isDevice,
    models: [...(role === 'decisions' ? (data?.decisions ?? []) : []), ...(data?.models ?? [])],
    problem: error ? messageOf(error) : undefined,
    loading: isFetching,
    isOn: Boolean(roles[role]),
    save: () => assign(connection),
    switchOff: () => assign(),
  }
}

/** Connects a service after it has answered once. */
export function useConnect(provider: Provider) {
  const client = useClient()
  const [form, setForm] = useState({
    key: '',
    baseUrl: provider.baseUrl ?? '',
    account: '',
    shared: false,
  })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const { data: me } = useData('accounts.me')
  const isHere = provider.privacy === 'local' || provider.kind === 'program'
  const needsUrl = provider.id === 'custom' || provider.privacy === 'local'
  const needsAccount = Boolean(provider.baseUrl?.includes('ACCOUNT_ID'))
  return {
    ...form,
    change: (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch })),
    needsUrl,
    needsAccount,
    // LM Studio asks for a key only when its owner switched that on, so the field may stay empty.
    takesKey: Boolean(provider.keyUrl) || ['custom', 'lm-studio'].includes(provider.id),
    /** What to do outside of the app first. */
    before: provider.keyUrl
      ? t(
          provider.keySteps ??
            'A key is a password that {name} makes for this app. Sign in there, create one and copy it here.',
          { name: provider.name },
        )
      : isHere && me?.host === 'server'
        ? t('It has to run on the server Flugpost runs on, not on the computer in front of you.')
        : provider.id === 'lm-studio'
          ? t(
              'Install it and load a model with a context length of 16000 or more. Then open Developer in it and switch on “Start server”. If you do not see Developer, switch on the developer mode in its settings.',
            )
          : provider.downloadUrl
            ? t('Install it, load a model in it and leave it running.')
            : undefined,
    link: provider.keyUrl
      ? { url: provider.keyUrl, label: t('Get a key from {name}', { name: provider.name }) }
      : provider.downloadUrl
        ? { url: provider.downloadUrl, label: t('Get {name}', { name: provider.name }) }
        : undefined,
    busy,
    problem,
    async connect() {
      setBusy(true)
      setProblem('')
      const { key, baseUrl, account, shared } = form
      try {
        await client.call('ai.connect', {
          provider: provider.id,
          key: key.trim() || undefined,
          baseUrl: needsUrl && baseUrl.trim() ? baseUrl.trim() : undefined,
          account: needsAccount ? account : undefined,
          shared,
        })
        play('save')
        toast(t('{name} is connected', { name: provider.name }))
        return true
      } catch (error) {
        setProblem(messageOf(error))
        return false
      } finally {
        setBusy(false)
      }
    },
  }
}

/** The choices of a feed or a folder, with an empty value for the setting from above. */
export function useAiChoices() {
  const { data: ai } = useData('ai.state')
  const { data: settings } = useData('settings.get')
  if (!ai?.ready.texts || !settings) return undefined
  const usual = (value: string) => t('As usual ({value})', { value: value.toLowerCase() })
  const titles = choices.titles()
  const usualTitles = new Map(titles).get(settings.ai.titles) ?? ''
  const yesOrNo = (isUsual: boolean): [string, string][] => [
    ['', usual(isUsual ? t('Yes') : t('No'))],
    ['yes', t('Yes')],
    ['no', t('No')],
  ]
  return {
    language: settings.ai.language,
    titles: [['', usual(usualTitles)], ...titles] as [string, string][],
    summaries: yesOrNo(settings.ai.summaries),
    articles: yesOrNo(settings.ai.articles),
  }
}

/** Yes, no or nothing, as the value of a choice. */
export const answerOf = (value: boolean | null | undefined) =>
  value === undefined || value === null ? '' : value ? 'yes' : 'no'
export const fromAnswer = (value: string) => (value === '' ? null : value === 'yes')

/** Work in the background fails without anyone watching, so it is told where people look for its results. */
export function useAiTrouble(): string | undefined {
  const { data: ai } = useData('ai.state')
  return (
    ai?.trouble && t('The AI could not finish its last task: {problem}', { problem: ai.trouble })
  )
}

/** How much of the AI of the server this person used, once they have used it or it has a limit. */
export function sharedUse({ shared, usedShared }: AiState): string | undefined {
  const limit = shared.monthlyTokens
  if (shared.connections.length === 0 || (!limit && !usedShared)) return
  const values = { n: number(usedShared), limit: number(limit) }
  if (!limit) return t('You used {n} tokens of it this month.', values)
  return usedShared < limit
    ? t('You used {n} of your {limit} tokens this month.', values)
    : t(
        'Your {limit} tokens for this month are used up. Connect an AI of your own to go on now.',
        values,
      )
}
