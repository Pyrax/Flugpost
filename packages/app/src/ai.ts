import type { AiRole, Output } from '@flugpost/core'
import { useState } from 'react'
import { messageOf, useClient, useData, useRun } from './data.ts'
import { useKept, useProblem } from './drafts.ts'
import { play } from './feedback.ts'
import { number, plural, t } from './language.ts'
import { choices } from './settings.ts'
import { toast } from './toast.ts'

export type AiState = Output<'ai.state'>
export type Provider = AiState['providers'][number]
export type AiConnection = AiState['own']['connections'][number]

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

/** The AI of a phone has a place of its own in the settings, and nothing to count. */
const isService = ({ isDevice }: { isDevice: boolean }) => !isDevice
export const hasService = ({ own, shared }: AiState) =>
  [...own.connections, ...shared.connections].some(isService)
export const hasOwnService = ({ own }: AiState) => own.connections.some(isService)

/** Whether AI is on, and what the person can do about it. */
export function aboutAi(state: AiState, isServer: boolean): string {
  const isOn = Boolean(state.ready.texts || state.ready.chat)
  const about = hasOwnService(state)
    ? isOn
      ? 'You decide below what AI changes and which model does what.'
      : 'AI is off, because no model is chosen below.'
    : !isOn
      ? 'AI is off until you connect one. You can use a free service, a program on your computer or your own API key.'
      : hasService(state)
        ? 'You can use what is shared with everyone on this server, or connect an AI of your own.'
        : 'The assistant and the big summaries need a larger AI: a free service, a program on your computer or your own API key.'
  return `${t(about)} ${t(isServer ? 'Keys stay on this server.' : 'Keys stay on this device.')}`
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
  /** What was typed narrows the list down. Choosing from it leaves the list as it is. */
  const [query, setQuery] = useState('')
  const { data, error, isFetching } = useData(
    'ai.models',
    { id: connection, shared },
    { enabled: Boolean(connection) && !isDevice },
  )
  const models = [
    ...new Set([...(role === 'decisions' ? (data?.decisions ?? []) : []), ...(data?.models ?? [])]),
  ]
  const wanted = query.trim().toLowerCase()
  const fits = models.filter((name) => name.toLowerCase().includes(wanted))
  /** Some services do not list everything they have, so another name can still be right. */
  const isUnknown = Boolean(model) && models.length > 0 && !models.includes(model)
  const chosen = connections.find(({ id }) => id === connection)
  /** There is no usual one. A program without a list, such as Codex, knows itself which one it uses. */
  const needsName = Boolean(data && chosen?.baseUrl) && models.length === 0
  const aboutModels = () => {
    if (error) return messageOf(error)
    if (!data) return undefined
    const name = chosen?.name ?? ''
    if (needsName)
      return t('{name} does not say which models it has. Type the name of one.', { name })
    if (models.length === 0) return undefined
    if (!isUnknown)
      return plural(models.length, '{n} model to choose from', '{n} models to choose from')
    return wanted && fits.length > 0
      ? plural(fits.length, '{n} model fits. Tap it below.', '{n} models fit. Tap one below.')
      : t('{name} does not list this model.', { name })
  }
  const assign = async (next?: string) =>
    (await run('ai.assign', { role, connection: next, model, shared })) !== false
  return {
    connections,
    connection,
    setConnection(next: string) {
      setConnection(next)
      setModel('')
      setQuery('')
    },
    model,
    setModel,
    type(next: string) {
      setModel(next)
      setQuery(next)
    },
    hasModels: !isDevice,
    /** The models to tap. The empty one at the top leaves the choice to Flugpost. */
    rows: wanted || models.length === 0 ? fits : ['', ...models],
    hint: aboutModels(),
    placeholder: isFetching ? t('Loading the models') : needsName ? undefined : t('The usual one'),
    isUnknown,
    isOn: Boolean(roles[role]),
    /** Without a model of its own, this job still gets done, see modelOf. */
    hasStandIn: role === 'decisions' && Boolean(roles.texts),
    save: () => assign(connection),
    switchOff: () => assign(),
  }
}

/** What to do outside of the app before a service can be connected. */
function stepsOf(provider: Provider, host?: Output<'accounts.me'>['host']): string | undefined {
  const { id, name, keyUrl, keySteps, downloadUrl, privacy, kind } = provider
  if (keyUrl)
    return t(
      keySteps ??
        'A key is a password that {name} makes for this app. Sign in there, create one and copy it here.',
      { name },
    )
  if (host === 'server' && (privacy === 'local' || kind === 'program'))
    return t('It has to run on the server Flugpost runs on, not on the computer in front of you.')
  if (!downloadUrl) return undefined
  const steps = t(
    id === 'lm-studio'
      ? 'Install it and load a model with a context length of 16000 or more. Then open Developer in it and switch on “Start server”. If you do not see Developer, switch on the developer mode in its settings.'
      : 'Install it, load a model in it and leave it running.',
  )
  if (host !== 'phone') return steps
  return [
    t('It runs on your computer. Phone and computer have to be in the same Wi-Fi.'),
    steps,
    t('Also switch on “{name}” in its settings, and enter the address of the computer here.', {
      name: id === 'ollama' ? 'Expose Ollama to the network' : 'Serve on Local Network',
    }),
  ].join(' ')
}

interface Taker {
  provider: Provider
  /** The id of the connection, and what it is called. */
  connection: string
  name: string
  shared: boolean
}

/** Asks in a message whether one connection should get all jobs. */
function useOffer() {
  const run = useRun()
  const giveAll = async ({ provider: { id, decisions }, connection, name, shared }: Taker) => {
    // As in ai.connect: without a decision model that costs nothing more, the one for titles decides.
    const decider = decisions && id !== 'openrouter' ? connection : undefined
    for (const { role } of aiRoles) {
      const to = role === 'decisions' ? decider : connection
      if ((await run('ai.assign', { role, connection: to, shared })) === false) return
    }
    toast(t('{name} does everything now', { name }))
  }
  return (question: string, taker: Taker) =>
    toast(question, { action: { label: t('Use it'), run: () => void giveAll(taker) } })
}

/** Forgets a connection. When it had a job, another one can take over. */
export function useDisconnect({ providers, own, shared: common }: AiState, shared: boolean) {
  const run = useRun()
  const offer = useOffer()
  const { connections, roles } = shared ? common : own
  return async ({ id, name }: AiConnection) => {
    if ((await run('ai.disconnect', { id, shared })) === false) return
    const other = connections.find((entry) => entry.id !== id && isService(entry))
    const provider = providers.find((entry) => entry.id === other?.provider)
    if (!other || !provider || !Object.values(roles).some((role) => role?.connection === id)) return
    offer(t('{name} is disconnected. Use {other} for everything?', { name, other: other.name }), {
      provider,
      connection: other.id,
      name: other.name,
      shared,
    })
  }
}

/** Connects a service after it has answered once, or takes another key or address for one. */
export function useConnect(provider: Provider, known?: AiConnection, isShared = false) {
  const client = useClient()
  const offer = useOffer()
  const { data: ai } = useData('ai.state')
  const { data: me } = useData('accounts.me')
  const isLocal = provider.privacy === 'local'
  // There, localhost is the phone itself.
  const isElsewhere = isLocal && me?.host === 'phone'
  const {
    value: form,
    change,
    forget,
  } = useKept(known ? undefined : `ai ${provider.id}`, () => ({
    key: '',
    baseUrl: known?.baseUrl ?? (isElsewhere ? '' : (provider.baseUrl ?? '')),
    account: '',
    model: '',
    shared: isShared,
  }))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useProblem()
  const needsUrl = provider.id === 'custom' || isLocal
  const needsAccount = Boolean(provider.baseUrl?.includes('ACCOUNT_ID'))
  return {
    ...form,
    change,
    needsUrl,
    /** The others have a usual address. */
    hasToTypeUrl: provider.id === 'custom' || isElsewhere || Boolean(known),
    urlExample: isElsewhere
      ? (provider.baseUrl ?? '').replace('localhost', '192.168.1.20').replace('/v1', '')
      : 'https://',
    needsAccount,
    // LM Studio asks for a key only when its owner switched that on, so the field may stay empty.
    takesKey: Boolean(provider.keyUrl) || ['custom', 'lm-studio'].includes(provider.id),
    /** What stays as it is when nothing is typed. */
    saved: known && t('Saved. Type to replace it.'),
    before: stepsOf(provider, me?.host),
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
      const { key, baseUrl, account, model, shared } = form
      const taken = ai?.[shared ? 'shared' : 'own'].roles
      try {
        const { id, name } = await client.call('ai.connect', {
          id: known?.id,
          provider: provider.id,
          key: key.trim() || undefined,
          baseUrl: needsUrl && baseUrl.trim() ? baseUrl.trim() : undefined,
          account: account || undefined,
          model: model.trim() || undefined,
          shared,
        })
        forget()
        play('save')
        if (!known && taken?.texts && taken.chat)
          offer(t('{name} is connected. Use it for everything?', { name }), {
            provider,
            connection: id,
            name,
            shared,
          })
        else toast(t('{name} is connected', { name }))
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
  const { data: settings } = useData('settings.get')
  if (!ai) return undefined
  return (
    limitReached(ai, settings?.ai.monthlyTokens) ??
    (ai.trouble && t('The AI could not finish its last task: {problem}', { problem: ai.trouble }))
  )
}

/** Which limit stops the AI until the next month: the own one, or the one of the administrator for shared AI. */
export function limitReached(ai: AiState, own = 0): string | undefined {
  if (own > 0 && ai.used >= own && hasService(ai))
    return t(
      'Your AI limit for this month is reached. AI goes on next month, or as soon as you raise the limit in the settings.',
    )
  const { roles, monthlyTokens } = ai.shared
  const usesShared = (['texts', 'chat'] as const).some((role) => roles[role] && !ai.own.roles[role])
  if (usesShared && monthlyTokens > 0 && ai.usedShared >= monthlyTokens)
    return t(
      'Your share of the AI for this month is used up. Connect an AI of your own to go on now.',
    )
  return undefined
}

/** How much of the AI of the server this person used, once they have used it or it has a limit. */
export function sharedUse({ shared, usedShared }: AiState): string | undefined {
  const limit = shared.monthlyTokens
  if (shared.connections.length === 0 || (!limit && !usedShared)) return
  const values = { n: number(usedShared), limit: number(limit) }
  return limit
    ? t('You used {n} of your {limit} tokens this month.', values)
    : t('You used {n} tokens of it this month.', values)
}
