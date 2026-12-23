import { messageOf, useClient, useData, useRun } from '@flugpost/app/data'
import { number, plural, t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { AiRole, Output } from '@flugpost/core'
import { CloudUpload, Laptop, Plus, ShieldAlert, Trash2, UserRound } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { play } from '../../app/sound.ts'
import {
  Button,
  Choice,
  Dialog,
  Field,
  IconButton,
  Loading,
  Switch,
  TextArea,
  useConfirm,
  useDraft,
} from '../../ui/index.tsx'
import { Section, useSettings } from './parts.tsx'

type State = Output<'ai.state'>
type ProviderView = State['providers'][number]

/** Where articles go when this service is used. Shown wherever a service is chosen. */
export const privacyLabels: Record<ProviderView['privacy'], { text: string; icon: ReactNode }> = {
  local: { text: 'Stays on this computer', icon: <Laptop /> },
  account: { text: 'Goes to your own account', icon: <UserRound /> },
  cloud: { text: 'Goes to the provider', icon: <CloudUpload /> },
  training: { text: 'The provider may learn from it', icon: <ShieldAlert /> },
}

const Privacy = ({ kind }: { kind: ProviderView['privacy'] }) => (
  <span
    className={`inline-flex items-center gap-1.5 text-sm [&_svg]:size-4 ${kind === 'training' ? 'text-alert' : 'text-muted'}`}
  >
    {privacyLabels[kind].icon} {t(privacyLabels[kind].text)}
  </span>
)

const roles: { role: AiRole; name: string; hint: string }[] = [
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

export function Ai() {
  const { data: ai } = useData('ai.state')
  const { data: me } = useData('accounts.me')
  const { settings, set } = useSettings()
  const [adding, setAdding] = useState<ProviderView | 'choose'>()
  if (!ai || !settings) return <Loading />
  const ready = Boolean(ai.ready.texts || ai.ready.chat)
  const isServerOwner = me?.host === 'server' && me.role === 'owner'
  return (
    <>
      <Section
        title={t('Connections')}
        about={t(
          'AI is off until you connect one. You can use a free service, a program on your computer or your own API key. Keys stay on this server or device.',
        )}
      >
        <Connections state={ai} shared={false} />
        {ai.shared.connections.length > 0 && (
          <p className="py-3 text-muted text-[0.9375rem]">
            {t('Shared by your administrator: {names}', {
              names: ai.shared.connections.map(({ name }) => name).join(', '),
            })}
          </p>
        )}
        <Button
          look={ready ? 'line' : 'solid'}
          className="mt-3"
          onClick={() => setAdding('choose')}
        >
          <Plus className="size-4" /> {t('Connect an AI')}
        </Button>
      </Section>
      {ready && (
        <>
          <Section title={t('Which model does what')}>
            {roles.map((entry) => (
              <RolePicker key={entry.role} {...entry} state={ai} shared={false} />
            ))}
          </Section>
          <Wishes />
          <Section title={t('Limit')}>
            <Choice
              label={t('Stop for the month after')}
              hint={t('{n} tokens used this month', { n: number(ai.used) })}
              value={settings.ai.monthlyTokens}
              options={[
                [500_000, t('{n} million tokens', { n: 0.5 })],
                [1_000_000, t('{n} million tokens', { n: 1 })],
                [3_000_000, t('{n} million tokens', { n: 3 })],
                [10_000_000, t('{n} million tokens', { n: 10 })],
                [50_000_000, t('{n} million tokens', { n: 50 })],
                [0, t('No limit')],
              ]}
              onChange={(monthlyTokens) => void set({ ai: { monthlyTokens } })}
            />
            <Usage rows={ai.usage} />
          </Section>
        </>
      )}
      {isServerOwner && (
        <Section
          title={t('For everyone on this server')}
          about={t(
            'People without their own connection use these. Each person has their own monthly limit.',
          )}
        >
          <Connections state={ai} shared />
          {ai.shared.connections.length > 0 &&
            roles.map((entry) => <RolePicker key={entry.role} {...entry} state={ai} shared />)}
        </Section>
      )}
      <Connect
        state={ai}
        open={adding}
        canShare={isServerOwner}
        onChoose={setAdding}
        onClose={() => setAdding(undefined)}
      />
    </>
  )
}

function Connections({ state, shared }: { state: State; shared: boolean }) {
  const run = useRun()
  const [dialog, confirm] = useConfirm()
  const list = shared ? state.shared.connections : state.own.connections
  if (list.length === 0)
    return shared ? <p className="py-2 text-muted">{t('Nothing is shared yet.')}</p> : null
  return (
    <div>
      {list.map((connection) => {
        const provider = state.providers.find(({ id }) => id === connection.provider)
        return (
          <div key={connection.id} className="feed-row">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{connection.name}</div>
              {provider && <Privacy kind={provider.privacy} />}
            </div>
            <IconButton
              label={t('Disconnect {name}', { name: connection.name })}
              onClick={async () => {
                const yes = await confirm({
                  title: t('Disconnect {name}?', { name: connection.name }),
                  text: t('The key is deleted. Texts written so far stay.'),
                  action: t('Disconnect'),
                })
                if (yes) await run('ai.disconnect', { id: connection.id, shared })
              }}
            >
              <Trash2 className="size-[1.1rem]" />
            </IconButton>
          </div>
        )
      })}
      {dialog}
    </div>
  )
}

function RolePicker({
  role,
  name,
  hint,
  state,
  shared,
}: {
  role: AiRole
  name: string
  hint: string
  state: State
  shared: boolean
}) {
  const [open, setOpen] = useState(false)
  const config = shared ? state.shared : state.own
  const assignment = config.roles[role]
  const inherited = !shared && !assignment ? state.shared.roles[role] : undefined
  const now = assignment ?? inherited
  const all = [...state.own.connections, ...state.shared.connections]
  const connection = all.find(({ id }) => id === now?.connection)
  return (
    <div className="setting">
      <div className="min-w-0">
        <div className="font-semibold text-[0.9375rem]">{t(name)}</div>
        <div className="hint">{t(hint)}</div>
      </div>
      <Button small onClick={() => setOpen(true)} className="max-w-full">
        <span className="truncate">
          {now ? `${connection?.name ?? ''}${now.model ? `: ${now.model}` : ''}` : t('Off')}
        </span>
      </Button>
      {open && (
        <PickModel
          role={role}
          title={t(name)}
          state={state}
          shared={shared}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

function PickModel({
  role,
  title,
  state,
  shared,
  onClose,
}: {
  role: AiRole
  title: string
  state: State
  shared: boolean
  onClose: () => void
}) {
  const run = useRun()
  const config = shared ? state.shared : state.own
  const [connection, setConnection] = useState(
    config.roles[role]?.connection ?? config.connections[0]?.id ?? '',
  )
  const [model, setModel] = useState(config.roles[role]?.model ?? '')
  const { data, error, isFetching } = useData(
    'ai.models',
    { id: connection, shared },
    { enabled: Boolean(connection) },
  )
  const suggestions =
    role === 'decisions'
      ? [...(data?.decisions ?? []), ...(data?.models ?? [])]
      : (data?.models ?? [])
  const save = async (next?: string) => {
    if ((await run('ai.assign', { role, connection: next, model, shared })) !== false) onClose()
  }
  return (
    <Dialog title={title} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save(connection)
        }}
      >
        {config.connections.length === 0 ? (
          <p className="text-muted">{t('Connect an AI of your own to choose a model.')}</p>
        ) : (
          <>
            <Choice
              label={t('Connection')}
              value={connection}
              options={config.connections.map(({ id, name }) => [id, name])}
              onChange={(next) => {
                setConnection(next)
                setModel('')
              }}
            />
            <Field
              label={t('Model')}
              list="models"
              placeholder={isFetching ? t('Loading the models') : t('The usual one')}
              value={model}
              spellCheck={false}
              autoCapitalize="none"
              hint={
                error
                  ? messageOf(error)
                  : suggestions.length > 0
                    ? plural(
                        suggestions.length,
                        '{n} model to choose from',
                        '{n} models to choose from',
                      )
                    : undefined
              }
              onChange={(event) => setModel(event.target.value)}
            />
            <datalist id="models">
              {suggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </>
        )}
        <div className="flex justify-end gap-2">
          {config.roles[role] && <Button onClick={() => void save()}>{t('Switch off')}</Button>}
          <Button look="solid" type="submit" disabled={!connection}>
            {t('Use this model')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function Wishes() {
  const { settings, set } = useSettings()
  const language = useDraft(
    settings?.ai.language ?? '',
    (next) => void set({ ai: { language: next } }),
  )
  const instructions = useDraft(
    settings?.ai.instructions ?? '',
    (next) => void set({ ai: { instructions: next } }),
  )
  if (!settings) return null
  const { ai } = settings
  return (
    <Section
      title={t('What AI changes')}
      about={t(
        'Everything AI writes is marked, and the original is one click away. Folders and feeds can have their own choices.',
      )}
    >
      <Choice
        label={t('Rewrite titles')}
        value={ai.titles}
        options={[
          ['never', t('Never')],
          ['clickbait', t('Only clickbait')],
          ['always', t('Always')],
        ]}
        onChange={(titles) => void set({ ai: { titles } })}
      />
      <Switch
        label={t('Write a short summary for each article')}
        checked={ai.summaries}
        onChange={(summaries) => void set({ ai: { summaries } })}
      />
      <Switch
        label={t('Briefing on Home')}
        hint={t('A few lines about what is new since your last visit')}
        checked={ai.briefing}
        onChange={(briefing) => void set({ ai: { briefing } })}
      />
      <Field
        className="py-3"
        label={t('Rewrite other languages into')}
        hint={t(
          'Titles and summaries in other languages appear in yours. Empty leaves them as they are.',
        )}
        placeholder={t('For example English')}
        {...language}
      />
      <TextArea
        className="py-3"
        label={t('Your instructions')}
        placeholder={t('For example: Keep it dry. Never use exclamation marks.')}
        {...instructions}
      />
    </Section>
  )
}

function Usage({ rows }: { rows: State['usage'] }) {
  if (rows.length === 0) return null
  return (
    <table className="stats-table mt-3">
      <thead>
        <tr>
          <th scope="col">{t('Model')}</th>
          <th scope="col">{t('For')}</th>
          <th scope="col">{t('Tokens')}</th>
          <th scope="col">{t('Cost')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.model} ${row.purpose}`}>
            <th scope="row" className="break-all">
              {row.model}
            </th>
            <td>{t(row.purpose)}</td>
            <td>{number(row.input + row.output)}</td>
            <td>{row.cost > 0 ? `$${row.cost.toFixed(row.cost < 0.1 ? 4 : 2)}` : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Connect({
  state,
  open,
  canShare,
  onChoose,
  onClose,
}: {
  state: State
  open: ProviderView | 'choose' | undefined
  canShare: boolean
  onChoose: (provider: ProviderView) => void
  onClose: () => void
}) {
  const provider = typeof open === 'object' ? open : undefined
  return (
    <Dialog
      wide={!provider}
      title={provider ? t('Connect {name}', { name: provider.name }) : t('Connect an AI')}
      open={Boolean(open)}
      onClose={onClose}
    >
      {provider ? (
        <ConnectForm provider={provider} canShare={canShare} onClose={onClose} />
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {state.providers.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="provider"
              onClick={() => onChoose(entry)}
            >
              <span className="font-semibold">{entry.name}</span>
              <span className="text-muted text-sm leading-snug">{t(entry.hint)}</span>
              <span className="mt-auto pt-1.5">
                <Privacy kind={entry.privacy} />
              </span>
            </button>
          ))}
        </div>
      )}
    </Dialog>
  )
}

function ConnectForm({
  provider,
  canShare,
  onClose,
}: {
  provider: ProviderView
  canShare: boolean
  onClose: () => void
}) {
  const client = useClient()
  const [key, setKey] = useState('')
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl ?? '')
  const [shared, setShared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const needsUrl =
    provider.id === 'custom' || provider.privacy === 'local' || provider.id === 'cloudflare'
  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault()
        setBusy(true)
        setProblem('')
        try {
          await client.call('ai.connect', {
            provider: provider.id,
            key: key || undefined,
            baseUrl: needsUrl && baseUrl ? baseUrl : undefined,
            shared,
          })
          play('save')
          toast(t('{name} is connected', { name: provider.name }))
          onClose()
        } catch (error) {
          setProblem(messageOf(error))
        }
        setBusy(false)
      }}
    >
      <p className="text-muted leading-relaxed">{t(provider.hint)}</p>
      <Privacy kind={provider.privacy} />
      {needsUrl && (
        <Field
          label={t('Address')}
          type="url"
          required={provider.id === 'custom'}
          placeholder="https://"
          value={baseUrl}
          spellCheck={false}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
      )}
      {(provider.keyUrl || provider.id === 'custom') && (
        <Field
          label={t('API key')}
          type="password"
          autoComplete="off"
          required={Boolean(provider.keyUrl)}
          value={key}
          hint={
            provider.keyUrl && (
              <a className="link" href={provider.keyUrl} target="_blank" rel="noopener noreferrer">
                {t('Get a key from {name}', { name: provider.name })}
              </a>
            )
          }
          onChange={(event) => setKey(event.target.value)}
        />
      )}
      {canShare && (
        <Switch
          label={t('Everyone on this server may use it')}
          hint={t('Only you can see and change it.')}
          checked={shared}
          onChange={setShared}
        />
      )}
      {problem && (
        <p role="alert" className="text-alert">
          {problem}
        </p>
      )}
      <Button look="solid" type="submit" busy={busy} className="justify-self-end">
        {t(busy ? 'Trying it out' : 'Connect')}
      </Button>
    </form>
  )
}
