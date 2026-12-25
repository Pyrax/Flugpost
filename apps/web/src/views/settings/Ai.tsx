import {
  type AiConnection,
  type AiState,
  aboutAi,
  aiRoles,
  hasOwnService,
  hasService,
  modelOf,
  type Provider,
  privacyTexts,
  sharedUse,
  useAiTrouble,
  useConnect,
  useDisconnect,
  useModelChoice,
} from '@flugpost/app/ai'
import { useData, useRun } from '@flugpost/app/data'
import { number, t } from '@flugpost/app/language'
import { problemWith } from '@flugpost/app/languages'
import { choices, useSettings } from '@flugpost/app/settings'
import type { AiRole } from '@flugpost/core'
import {
  Check,
  CloudUpload,
  Ellipsis,
  Laptop,
  Plus,
  ShieldAlert,
  Smartphone,
  UserRound,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import {
  Button,
  Choice,
  Dialog,
  Field,
  Switch,
  TextArea,
  useConfirm,
  useDraft,
  WebLink,
} from '../../ui/index.tsx'
import { Menu } from '../../ui/menu.tsx'
import { once } from '../../ui/once.ts'
import { Waiting } from '../../ui/Waiting.tsx'
import { DeviceAi } from './DeviceAi.tsx'
import { Mistake, Section } from './parts.tsx'

const privacyIcons: Record<Provider['privacy'], ReactNode> = {
  device: <Smartphone />,
  local: <Laptop />,
  account: <UserRound />,
  cloud: <CloudUpload />,
  training: <ShieldAlert />,
}

const Privacy = ({ kind }: { kind: Provider['privacy'] }) => (
  <span
    className={`inline-flex items-start gap-1.5 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:flex-none ${kind === 'training' ? 'text-alert' : 'text-muted'}`}
  >
    {privacyIcons[kind]} {t(privacyTexts[kind])}
  </span>
)

export function Ai() {
  const { data: ai } = useData('ai.state')
  const { data: me } = useData('accounts.me')
  const { settings, set } = useSettings()
  const run = useRun()
  const [adding, setAdding] = useState<Provider | 'choose'>()
  const trouble = useAiTrouble()
  if (!ai || !settings) return <Waiting for={['ai.state', 'settings.get']} />
  const ready = Boolean(ai.ready.texts || ai.ready.chat)
  const isConnected = ready || hasOwnService(ai)
  const isServerOwner = me?.host === 'server' && me.role === 'owner'
  return (
    <>
      <DeviceAi />
      <Section title={t('Your AI')} about={aboutAi(ai, me?.host === 'server')}>
        <Connections state={ai} shared={false} />
        {trouble && <p className="py-3 text-alert">{trouble}</p>}
        {ai.shared.connections.length > 0 && (
          <p className="py-3 text-muted text-[0.9375rem]">
            {t('Shared with everyone: {names}', {
              names: ai.shared.connections.map(({ name }) => name).join(', '),
            })}
            {sharedUse(ai) && <span className="block">{sharedUse(ai)}</span>}
          </p>
        )}
        <Button
          look={isConnected ? 'line' : 'solid'}
          className="mt-3"
          onClick={() => setAdding('choose')}
        >
          <Plus className="size-4" /> {t('Connect an AI')}
        </Button>
      </Section>
      {ready && (
        <>
          <Wishes hasChat={Boolean(ai.ready.chat)} />
          {hasService(ai) && (
            <Section title={t('Limit')}>
              <Choice
                label={t('Stop for the month after')}
                hint={t(
                  '{n} tokens used this month. AI services count text in tokens, and a long article has a few thousand.',
                  { n: number(ai.used) },
                )}
                value={settings.ai.monthlyTokens}
                options={choices.tokens(settings.ai.monthlyTokens)}
                onChange={(monthlyTokens) => void set({ ai: { monthlyTokens } })}
              />
              <Usage rows={ai.usage} />
            </Section>
          )}
        </>
      )}
      {isConnected && (
        <Section title={t('Which model does what')}>
          {aiRoles.map((entry) => (
            <RolePicker key={entry.role} {...entry} state={ai} shared={false} />
          ))}
        </Section>
      )}
      {isServerOwner && (
        <Section
          title={t('For everyone on this server')}
          about={t(
            'People without their own connection use these. How much each of them used is under People and groups.',
          )}
        >
          <Connections state={ai} shared />
          {ai.shared.connections.length > 0 &&
            aiRoles.map((entry) => <RolePicker key={entry.role} {...entry} state={ai} shared />)}
          {ai.shared.connections.length > 0 && (
            <Choice
              label={t('Limit for each person')}
              hint={t('For each month. Someone who reached it can connect an AI of their own.')}
              value={ai.shared.monthlyTokens}
              options={choices.tokens(ai.shared.monthlyTokens)}
              onChange={(monthlyTokens) => void run('ai.limitShared', { monthlyTokens })}
            />
          )}
        </Section>
      )}
      <Connect
        state={ai}
        open={adding}
        canShare={isServerOwner}
        onChoose={setAdding}
        // A slow service may answer when another window is open already.
        onClose={() => setAdding((now) => (now === adding ? undefined : now))}
      />
    </>
  )
}

function Connections({ state, shared }: { state: AiState; shared: boolean }) {
  const disconnect = useDisconnect(state, shared)
  const [dialog, confirm] = useConfirm()
  const [changing, setChanging] = useState<{ provider: Provider; known: AiConnection }>()
  // The AI of this phone has a place of its own above.
  const { connections, roles } = shared ? state.shared : state.own
  const list = connections.filter(({ isDevice }) => !isDevice)
  const close = () => setChanging((now) => (now === changing ? undefined : now))
  const used = new Set(Object.values(roles).map((role) => role?.connection))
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
              {!used.has(connection.id) && (
                <div className="text-muted text-sm">{t('Not in use')}</div>
              )}
              {provider && <Privacy kind={provider.privacy} />}
            </div>
            <Menu
              label={t('Options for {name}', { name: connection.name })}
              trigger={<Ellipsis className="size-5" />}
              items={[
                // A program has neither a key nor an address.
                provider &&
                  provider.kind !== 'program' && {
                    label: t('Change'),
                    run: () => setChanging({ provider, known: connection }),
                  },
                {
                  label: t('Disconnect'),
                  danger: true,
                  run: async () => {
                    const yes = await confirm({
                      title: t('Disconnect {name}?', { name: connection.name }),
                      text: t('The key is deleted. Texts written so far stay.'),
                      action: t('Disconnect'),
                    })
                    if (yes) await disconnect(connection)
                  },
                },
              ]}
            />
          </div>
        )
      })}
      {changing && (
        <Dialog open title={t('Change {name}', { name: changing.known.name })} onClose={close}>
          <ConnectForm {...changing} shared={shared} onClose={close} />
        </Dialog>
      )}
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
  state: AiState
  shared: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="setting">
      <div className="min-w-0">
        <div className="font-semibold text-[0.9375rem]">{t(name)}</div>
        <div className="hint">{t(hint)}</div>
      </div>
      <Button small onClick={() => setOpen(true)} className="max-w-full">
        <span className="truncate">{modelOf(state, role, shared)}</span>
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
  state: AiState
  shared: boolean
  onClose: () => void
}) {
  const choice = useModelChoice(role, state, shared)
  const { connections, rows, isUnknown, hint } = choice
  return (
    <Dialog title={title} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={once(async () => {
          if (await choice.save()) onClose()
        })}
      >
        {connections.length === 0 ? (
          <p className="text-muted">{t('Connect an AI of your own to choose a model.')}</p>
        ) : (
          <>
            <Choice
              label={t('Connection')}
              value={choice.connection}
              options={connections.map(({ id, name }) => [id, name])}
              onChange={choice.setConnection}
            />
            {choice.hasModels && (
              <>
                <Field
                  label={t('Model')}
                  placeholder={choice.placeholder}
                  value={choice.model}
                  spellCheck={false}
                  autoCapitalize="none"
                  hint={hint}
                  // Another name takes the place of this one, and is not added to it.
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => choice.type(event.target.value)}
                  onKeyDown={(event) => {
                    const [first] = choice.rows.filter(Boolean)
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                    if (!isUnknown || !first) return
                    // It was typed to find one, and is no model itself.
                    event.preventDefault()
                    choice.setModel(first)
                  }}
                />
                {rows.length > 0 && (
                  <div className="choices !p-1">
                    {rows.map((name) => (
                      <button
                        key={name}
                        type="button"
                        className="menu-item"
                        aria-pressed={name === choice.model}
                        onClick={() => choice.setModel(name)}
                      >
                        <span className="wrap-anywhere min-w-0 flex-1">
                          {name || t('The usual one')}
                        </span>
                        {name === choice.model && <Check className="size-4 flex-none" />}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
        {choice.connection && (
          <div className="flex flex-wrap justify-end gap-2">
            {choice.isOn && (
              <Button onClick={async () => (await choice.switchOff()) && onClose()}>
                {t(choice.hasStandIn ? 'The same as for titles' : 'Switch off')}
              </Button>
            )}
            <Button look="solid" type="submit">
              {t(isUnknown ? 'Use it anyway' : 'Use it')}
            </Button>
          </div>
        )}
      </form>
    </Dialog>
  )
}

/** Only the AI for the assistant and summaries writes the briefing. */
function Wishes({ hasChat }: { hasChat: boolean }) {
  const { settings, set } = useSettings()
  const language = useDraft(settings?.ai.language ?? '', (next) => set({ ai: { language: next } }))
  const instructions = useDraft(settings?.ai.instructions ?? '', (next) =>
    set({ ai: { instructions: next } }),
  )
  if (!settings) return null
  const { ai } = settings
  const problem = problemWith(ai.language)
  return (
    <Section
      title={t('What AI changes')}
      about={t(
        'Everything AI writes is marked, and you can always see the original. Folders and feeds can have their own choices.',
      )}
    >
      <Choice
        label={t('Rewrite titles')}
        value={ai.titles}
        options={choices.titles()}
        onChange={(titles) => void set({ ai: { titles } })}
      />
      <Switch
        label={t('Write a short summary for each article')}
        checked={ai.summaries}
        onChange={(summaries) => void set({ ai: { summaries } })}
      />
      {hasChat && (
        <Switch
          label={t('Briefing on Home')}
          hint={t('A few lines about what is new since your last visit')}
          checked={ai.briefing}
          onChange={(briefing) => void set({ ai: { briefing } })}
        />
      )}
      <Field
        className="py-3"
        label={t('Translate titles and summaries into')}
        hint={t('Leave it empty to keep them as they are.')}
        placeholder={t('For example English')}
        maxLength={40}
        {...language}
      />
      <Switch
        label={t('Translate whole articles too')}
        hint={
          problem ??
          t(
            'As soon as you open one in another language. This uses more AI than titles and summaries.',
          )
        }
        checked={ai.articles && !problem}
        disabled={Boolean(problem)}
        onChange={(articles) => void set({ ai: { articles } })}
      />
      <TextArea
        className="py-3"
        label={t('Your instructions')}
        placeholder={t('For example: Keep it dry. Never use exclamation marks.')}
        maxLength={2000}
        {...instructions}
      />
    </Section>
  )
}

function Usage({ rows }: { rows: AiState['usage'] }) {
  if (rows.length === 0) return null
  // Models on the own computer and free ones say nothing about a price.
  const hasCosts = rows.some(({ cost }) => cost > 0)
  return (
    <table className="stats-table mt-3">
      <thead>
        <tr>
          <th scope="col">{t('Model')}</th>
          <th scope="col" className="max-sm:hidden">
            {t('For')}
          </th>
          <th scope="col">{t('Tokens')}</th>
          {hasCosts && <th scope="col">{t('Cost')}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.model} ${row.purpose}`}>
            <th scope="row" className="wrap-anywhere">
              {row.model}
              <span className="block text-muted text-sm sm:hidden">{t(row.purpose)}</span>
            </th>
            <td className="max-sm:hidden">{t(row.purpose)}</td>
            <td>{number(row.input + row.output)}</td>
            {hasCosts && (
              <td>{row.cost > 0 ? `$${row.cost.toFixed(row.cost < 0.1 ? 4 : 2)}` : ''}</td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const showAgain = (place: Element | null) => place?.scrollIntoView({ block: 'center' })

function Connect({
  state,
  open,
  canShare,
  onChoose,
  onClose,
}: {
  state: AiState
  open: Provider | 'choose' | undefined
  canShare: boolean
  onChoose: (next: Provider | 'choose') => void
  onClose: () => void
}) {
  const provider = typeof open === 'object' ? open : undefined
  /** Whoever goes back to compare finds the list where they left it. */
  const [last, setLast] = useState<string>()
  return (
    <Dialog
      wide={!provider}
      title={
        !provider
          ? t('Connect an AI')
          : provider.id === 'custom'
            ? t('Connect another service')
            : t('Connect {name}', { name: provider.name })
      }
      open={Boolean(open)}
      onClose={onClose}
      onBack={provider && (() => onChoose('choose'))}
    >
      {provider ? (
        <ConnectForm provider={provider} canShare={canShare} onClose={onClose} />
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {state.providers.map((entry) => (
            <button
              key={entry.id}
              type="button"
              ref={entry.id === last ? showAgain : undefined}
              className="provider"
              onClick={() => {
                setLast(entry.id)
                onChoose(entry)
              }}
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
  known,
  shared,
  canShare,
  onClose,
}: {
  provider: Provider
  /** The connection that gets another key or address. */
  known?: AiConnection
  shared?: boolean
  canShare?: boolean
  onClose: () => void
}) {
  const form = useConnect(provider, known, shared)
  const { change } = form
  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault()
        if (await form.connect()) onClose()
      }}
    >
      {!known && <p className="text-muted leading-relaxed">{t(provider.hint)}</p>}
      <Privacy kind={provider.privacy} />
      {(form.before || form.link) && (
        <p className="leading-relaxed">
          {form.before} {form.link && <WebLink href={form.link.url}>{form.link.label}</WebLink>}
        </p>
      )}
      {form.needsUrl && (
        <Field
          label={t('Address')}
          inputMode="url"
          autoCapitalize="none"
          required={form.hasToTypeUrl}
          placeholder={form.urlExample}
          value={form.baseUrl}
          spellCheck={false}
          onChange={(event) => change({ baseUrl: event.target.value })}
        />
      )}
      {form.needsAccount && (
        <Field
          label={t('Account ID')}
          autoComplete="off"
          autoCapitalize="none"
          required={!known}
          placeholder={form.saved}
          value={form.account}
          spellCheck={false}
          onChange={(event) => change({ account: event.target.value })}
        />
      )}
      {form.takesKey && (
        <Field
          label={provider.keyUrl ? t('API key') : t('{label} (optional)', { label: t('API key') })}
          type="password"
          autoComplete="off"
          required={Boolean(provider.keyUrl) && !known}
          placeholder={known?.hasKey ? form.saved : undefined}
          value={form.key}
          onChange={(event) => change({ key: event.target.value })}
        />
      )}
      {/* Later, it is chosen like any other below the connections. */}
      {provider.id === 'custom' && !known && (
        <Field
          label={t('{label} (optional)', { label: t('Model') })}
          hint={t('Only for a service that does not say which models it has.')}
          autoCapitalize="none"
          spellCheck={false}
          value={form.model}
          onChange={(event) => change({ model: event.target.value })}
        />
      )}
      {canShare && provider.kind !== 'program' && (
        <Switch
          label={t('Everyone on this server may use it')}
          hint={t('Only you can see and change it.')}
          checked={form.shared}
          onChange={(shared) => change({ shared })}
        />
      )}
      {form.problem && <Mistake>{form.problem}</Mistake>}
      <Button look="solid" type="submit" busy={form.busy} className="justify-self-end">
        {t(form.busy ? 'Trying it out' : known ? 'Save' : 'Connect')}
      </Button>
    </form>
  )
}
