import {
  type AiState,
  aiRoles,
  modelOf,
  type Provider,
  privacyTexts,
  sharedUse,
  useAiTrouble,
  useConnect,
  useModelChoice,
} from '@flugpost/app/ai'
import { useData, useRun } from '@flugpost/app/data'
import { number, plural, t } from '@flugpost/app/language'
import { problemWith } from '@flugpost/app/languages'
import { choices, useSettings } from '@flugpost/app/settings'
import type { AiRole } from '@flugpost/core'
import { CloudUpload, Laptop, Plus, ShieldAlert, Smartphone, Trash2, UserRound } from 'lucide-react'
import { type ReactNode, useState } from 'react'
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
  WebLink,
} from '../../ui/index.tsx'
import { DeviceAi } from './DeviceAi.tsx'
import { Section } from './parts.tsx'

const privacyIcons: Record<Provider['privacy'], ReactNode> = {
  device: <Smartphone />,
  local: <Laptop />,
  account: <UserRound />,
  cloud: <CloudUpload />,
  training: <ShieldAlert />,
}

const Privacy = ({ kind }: { kind: Provider['privacy'] }) => (
  <span
    className={`inline-flex items-center gap-1.5 text-sm [&_svg]:size-4 ${kind === 'training' ? 'text-alert' : 'text-muted'}`}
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
  if (!ai || !settings) return <Loading />
  const ready = Boolean(ai.ready.texts || ai.ready.chat)
  const isServerOwner = me?.host === 'server' && me.role === 'owner'
  // The AI of a phone has nothing to count.
  const isCounted = [...ai.own.connections, ...ai.shared.connections].some(
    ({ isDevice }) => !isDevice,
  )
  const hasOwn = ai.own.connections.some(({ isDevice }) => !isDevice)
  return (
    <>
      <DeviceAi />
      <Section
        title={t('Your AI')}
        about={t(
          ai.shared.connections.length > 0
            ? 'You can use what your administrator shares, or connect an AI of your own. Keys stay on this server or device.'
            : ready && !isCounted
              ? 'The assistant and the big summaries need a larger AI: a free service, a program on your computer or your own API key. Keys stay on this server or device.'
              : hasOwn && !ready
                ? 'AI is off. Choose below which model does what.'
                : 'AI is off until you connect one. You can use a free service, a program on your computer or your own API key. Keys stay on this server or device.',
        )}
      >
        <Connections state={ai} shared={false} />
        {trouble && <p className="py-3 text-alert">{trouble}</p>}
        {ai.shared.connections.length > 0 && (
          <p className="py-3 text-muted text-[0.9375rem]">
            {t('Shared by your administrator: {names}', {
              names: ai.shared.connections.map(({ name }) => name).join(', '),
            })}
            {sharedUse(ai) && <span className="block">{sharedUse(ai)}</span>}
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
      {(ready || hasOwn) && (
        <Section title={t('Which model does what')}>
          {aiRoles.map((entry) => (
            <RolePicker key={entry.role} {...entry} state={ai} shared={false} />
          ))}
        </Section>
      )}
      {ready && (
        <>
          <Wishes hasChat={Boolean(ai.ready.chat)} />
          {isCounted && (
            <Section title={t('Limit')}>
              <Choice
                label={t('Stop for the month after')}
                hint={t('{n} tokens used this month. A long article is a few thousand.', {
                  n: number(ai.used),
                })}
                value={settings.ai.monthlyTokens}
                options={choices.tokens()}
                onChange={(monthlyTokens) => void set({ ai: { monthlyTokens } })}
              />
              <Usage rows={ai.usage} />
            </Section>
          )}
        </>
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
              options={choices.tokens()}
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
        onClose={() => setAdding(undefined)}
      />
    </>
  )
}

function Connections({ state, shared }: { state: AiState; shared: boolean }) {
  const run = useRun()
  const [dialog, confirm] = useConfirm()
  // The AI of this phone has a place of its own above.
  const list = (shared ? state.shared : state.own).connections.filter(({ isDevice }) => !isDevice)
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
  const { connections, models } = choice
  return (
    <Dialog title={title} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (await choice.save()) onClose()
        }}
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
            {choice.hasModels && models.length > 0 && models.length <= 40 && (
              <Choice
                label={t('Model')}
                value={choice.model}
                options={[
                  ['', t('The usual one')],
                  ...[...new Set([choice.model, ...models])]
                    .filter(Boolean)
                    .map((name): [string, string] => [name, name]),
                ]}
                onChange={choice.setModel}
              />
            )}
            {choice.hasModels && (models.length === 0 || models.length > 40) && (
              <>
                {/* With its cross, one click shows all models instead of the ones like the current name. */}
                <Field
                  type="search"
                  label={t('Model')}
                  list="models"
                  placeholder={choice.loading ? t('Loading the models') : t('The usual one')}
                  value={choice.model}
                  spellCheck={false}
                  autoCapitalize="none"
                  hint={
                    choice.problem ??
                    (models.length > 0
                      ? plural(
                          models.length,
                          '{n} model to choose from',
                          '{n} models to choose from',
                        )
                      : undefined)
                  }
                  onChange={(event) => choice.setModel(event.target.value)}
                />
                <datalist id="models">
                  {models.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </>
            )}
          </>
        )}
        <div className="flex justify-end gap-2">
          {choice.isOn && (
            <Button onClick={async () => (await choice.switchOff()) && onClose()}>
              {t('Switch off')}
            </Button>
          )}
          <Button look="solid" type="submit" disabled={!choice.connection}>
            {t('Use this model')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Only the AI for the assistant and summaries writes the briefing. */
function Wishes({ hasChat }: { hasChat: boolean }) {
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
  const problem = problemWith(ai.language)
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
        label={t('Rewrite other languages into')}
        hint={t(
          'Titles and summaries in other languages appear in yours. Empty leaves them as they are.',
        )}
        placeholder={t('For example English')}
        {...language}
      />
      <Switch
        label={t('Translate whole articles')}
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
          <th scope="col">{t('For')}</th>
          <th scope="col">{t('Tokens')}</th>
          {hasCosts && <th scope="col">{t('Cost')}</th>}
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
            {hasCosts && (
              <td>{row.cost > 0 ? `$${row.cost.toFixed(row.cost < 0.1 ? 4 : 2)}` : ''}</td>
            )}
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
  state: AiState
  open: Provider | 'choose' | undefined
  canShare: boolean
  onChoose: (next: Provider | 'choose') => void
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
        <ConnectForm
          provider={provider}
          canShare={canShare}
          onBack={() => onChoose('choose')}
          onClose={onClose}
        />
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
  onBack,
  onClose,
}: {
  provider: Provider
  canShare: boolean
  onBack: () => void
  onClose: () => void
}) {
  const form = useConnect(provider)
  const { change } = form
  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault()
        if (await form.connect()) onClose()
      }}
    >
      <p className="text-muted leading-relaxed">{t(provider.hint)}</p>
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
          required={provider.id === 'custom'}
          placeholder="https://"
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
          required
          value={form.account}
          spellCheck={false}
          onChange={(event) => change({ account: event.target.value })}
        />
      )}
      {form.takesKey && (
        <Field
          label={t('API key')}
          type="password"
          autoComplete="off"
          required={Boolean(provider.keyUrl)}
          value={form.key}
          onChange={(event) => change({ key: event.target.value })}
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
      {form.problem && (
        <p role="alert" className="text-alert">
          {form.problem}
        </p>
      )}
      <div className="flex justify-between gap-2">
        <Button onClick={onBack}>{t('Back')}</Button>
        <Button look="solid" type="submit" busy={form.busy}>
          {t(form.busy ? 'Trying it out' : 'Connect')}
        </Button>
      </div>
    </form>
  )
}
