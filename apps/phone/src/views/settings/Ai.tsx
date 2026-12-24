import {
  type AiState,
  aiRoles,
  modelOf,
  type Provider,
  privacyTexts,
  useAiTrouble,
  useConnect,
  useModelChoice,
} from '@flugpost/app/ai'
import { useData, useRun } from '@flugpost/app/data'
import { number, t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import type { AiRole } from '@flugpost/core'
import { CloudUpload, type IconNode, Laptop, Plus, ShieldAlert, Trash2, UserRound } from 'lucide'
import { openLink } from '../../reading/actions.ts'
import { goBack, navigate } from '../../router.ts'
import { Choice, Page, SavedField } from '../../ui/form.tsx'
import {
  Button,
  cx,
  Field,
  Group,
  Icon,
  IconButton,
  Line,
  Loading,
  Tap,
  Toggle,
} from '../../ui/index.tsx'
import { ask } from '../../ui/sheet.tsx'

const privacyIcons: Record<Provider['privacy'], IconNode> = {
  local: Laptop,
  account: UserRound,
  cloud: CloudUpload,
  training: ShieldAlert,
}

const Privacy = ({ kind }: { kind: Provider['privacy'] }) => (
  <view className="flex flex-row items-center gap-2">
    <Icon icon={privacyIcons[kind]} color={kind === 'training' ? 'alert' : 'muted'} size={15} />
    <text className={cx('text-sm', kind === 'training' ? 'text-alert' : 'text-muted')}>
      {t(privacyTexts[kind])}
    </text>
  </view>
)

export function Ai() {
  const { data: ai } = useData('ai.state')
  const { settings, set } = useSettings()
  const run = useRun()
  const trouble = useAiTrouble()
  if (!ai || !settings) return <Loading />
  const isReady = Boolean(ai.ready.texts || ai.ready.chat)
  return (
    <>
      <Group
        title={t('Connections')}
        about={t(
          'AI is off until you connect one. You can use a free service or your own API key. Keys stay on this phone.',
        )}
      >
        {ai.own.connections.map(({ id, name, provider }) => {
          const service = ai.providers.find((entry) => entry.id === provider)
          return (
            <view key={id} className="flex flex-row items-center border-line border-b py-3">
              <view className="flex min-w-0 flex-1 flex-col gap-1">
                <text className="font-strong text-base text-ink">{name}</text>
                {service ? <Privacy kind={service.privacy} /> : null}
              </view>
              <IconButton
                icon={Trash2}
                color="muted"
                size={19}
                label={t('Disconnect {name}', { name })}
                onTap={() =>
                  ask(
                    t('Disconnect {name}?', { name }),
                    t('The key is deleted. Texts written so far stay.'),
                    {
                      label: t('Disconnect'),
                      danger: true,
                      run: () => void run('ai.disconnect', { id, shared: false }),
                    },
                  )
                }
              />
            </view>
          )
        })}
        {trouble ? (
          <text className="py-3 text-alert text-base leading-normal">{trouble}</text>
        ) : null}
        <view className="flex flex-row pt-3">
          <Button
            look={isReady ? 'line' : 'solid'}
            icon={Plus}
            onTap={() => navigate({ view: 'settings', id: 'connect' })}
          >
            {t('Connect an AI')}
          </Button>
        </view>
      </Group>
      {isReady ? (
        <>
          <Group title={t('Which model does what')}>
            {aiRoles.map(({ role, name, hint }) => (
              <Line
                key={role}
                title={t(name)}
                about={t(hint)}
                value={modelOf(ai, role, false)}
                onTap={() => navigate({ view: 'settings', id: `model ${role}` })}
              />
            ))}
          </Group>
          <Group
            title={t('What AI changes')}
            about={t(
              'Everything AI writes is marked, and the original is one tap away. Folders and feeds can have their own choices.',
            )}
          >
            <Choice
              title={t('Rewrite titles')}
              value={settings.ai.titles}
              options={choices.titles()}
              onChange={(titles) => void set({ ai: { titles } })}
            />
            <Toggle
              title={t('Write a short summary for each article')}
              on={settings.ai.summaries}
              onChange={(summaries) => void set({ ai: { summaries } })}
            />
            <Toggle
              title={t('Briefing on Home')}
              about={t('A few lines about what is new since your last visit')}
              on={settings.ai.briefing}
              onChange={(briefing) => void set({ ai: { briefing } })}
            />
            <view className="flex flex-col gap-4 pt-4">
              <SavedField
                label={t('Rewrite other languages into')}
                hint={t(
                  'Titles and summaries in other languages appear in yours. Empty leaves them as they are.',
                )}
                placeholder={t('For example English')}
                value={settings.ai.language}
                onSave={(language) => void set({ ai: { language } })}
              />
              <SavedField
                label={t('Your instructions')}
                placeholder={t('For example: Keep it dry. Never use exclamation marks.')}
                lines={3}
                value={settings.ai.instructions}
                onSave={(instructions) => void set({ ai: { instructions } })}
              />
            </view>
          </Group>
          <Group title={t('Limit')}>
            <Choice
              title={t('Stop for the month after')}
              about={t('{n} tokens used this month', { n: number(ai.used) })}
              value={settings.ai.monthlyTokens}
              options={choices.tokens()}
              onChange={(monthlyTokens) => void set({ ai: { monthlyTokens } })}
            />
            {ai.usage.map((row) => (
              <Line
                key={`${row.model} ${row.purpose}`}
                title={row.model}
                about={t(row.purpose)}
                value={[
                  number(row.input + row.output),
                  row.cost > 0 && `$${row.cost.toFixed(row.cost < 0.1 ? 4 : 2)}`,
                ]
                  .filter(Boolean)
                  .join(', ')}
              />
            ))}
          </Group>
        </>
      ) : null}
    </>
  )
}

/** All services that can be connected from a phone, or one of them with its fields. */
export function ConnectAi({ provider: id }: { provider?: string }) {
  const { data: ai } = useData('ai.state')
  const provider = ai?.providers.find((entry) => entry.id === id)
  if (provider)
    return (
      <Page title={provider.name}>
        <ConnectForm provider={provider} />
      </Page>
    )
  return (
    <Page title={t('Connect an AI')}>
      <view className="flex flex-col gap-3 px-5 pt-5">
        {ai?.providers.map(({ id, name, hint, privacy }) => (
          <Tap
            key={id}
            onTap={() => navigate({ view: 'settings', id: `connect ${id}` })}
            className="flex flex-col gap-1.5 rounded-ui border border-edge px-4 py-3.5"
          >
            <text className="font-strong text-base text-ink">{name}</text>
            <text className="text-muted text-sm leading-snug">{t(hint)}</text>
            <Privacy kind={privacy} />
          </Tap>
        ))}
      </view>
    </Page>
  )
}

function ConnectForm({ provider }: { provider: Provider }) {
  const form = useConnect(provider)
  const { change, link } = form
  return (
    <view className="flex flex-col gap-5 px-5 pt-6">
      <view className="flex flex-col gap-2.5">
        <text className="text-base text-ink leading-normal">{t(provider.hint)}</text>
        <Privacy kind={provider.privacy} />
        {form.before ? (
          <text className="text-base text-ink leading-normal">{form.before}</text>
        ) : null}
        {link ? (
          <Tap role="link" onTap={() => openLink(link.url)} className="py-1.5">
            <text className="text-accent text-base">{link.label}</text>
          </Tap>
        ) : null}
      </view>
      {form.needsUrl ? (
        <Field
          label={t('Address')}
          placeholder="https://"
          value={form.baseUrl}
          onChange={(baseUrl) => change({ baseUrl })}
        />
      ) : null}
      {form.needsAccount ? (
        <Field
          label={t('Account ID')}
          value={form.account}
          onChange={(account) => change({ account })}
        />
      ) : null}
      {form.takesKey ? (
        <Field
          label={t('API key')}
          type="password"
          value={form.key}
          onChange={(key) => change({ key })}
          problem={form.problem}
        />
      ) : form.problem ? (
        <text className="text-alert text-sm">{form.problem}</text>
      ) : null}
      <Button
        look="solid"
        busy={form.busy}
        disabled={
          (Boolean(provider.keyUrl) && !form.key.trim()) ||
          (form.needsAccount && !form.account.trim())
        }
        onTap={async () => {
          if (!(await form.connect())) return
          // Back to the settings, over the list of services.
          goBack()
          goBack()
        }}
      >
        {form.busy ? t('Trying it out') : t('Connect')}
      </Button>
    </view>
  )
}

export function PickModel({ role }: { role: AiRole }) {
  const { data: ai } = useData('ai.state')
  const name = aiRoles.find((entry) => entry.role === role)?.name ?? ''
  return <Page title={t(name)}>{ai ? <ModelForm role={role} state={ai} /> : <Loading />}</Page>
}

function ModelForm({ role, state }: { role: AiRole; state: AiState }) {
  const choice = useModelChoice(role, state, false)
  const { connections, connection, models, model } = choice
  const words = model.trim().toLowerCase()
  const found = models.filter((name) => name !== model && name.toLowerCase().includes(words))
  return (
    <view className="flex flex-col gap-5 px-5 pt-6">
      <text className="text-base text-muted leading-normal">
        {t(aiRoles.find((entry) => entry.role === role)?.hint ?? '')}
      </text>
      {connections.length > 1 ? (
        <Choice
          title={t('Connection')}
          value={connection}
          options={connections.map(({ id, name }) => [id, name])}
          onChange={choice.setConnection}
        />
      ) : null}
      <Field
        label={t('Model')}
        placeholder={choice.loading ? t('Loading the models') : t('The usual one')}
        problem={choice.problem}
        value={model}
        onChange={choice.setModel}
      />
      <Button
        look="solid"
        disabled={!connection}
        onTap={async () => {
          if (await choice.save()) goBack()
        }}
      >
        {t('Use this model')}
      </Button>
      {choice.isOn ? (
        <Button
          onTap={async () => {
            if (await choice.switchOff()) goBack()
          }}
        >
          {t('Switch off')}
        </Button>
      ) : null}
      <view className="flex flex-col">
        {found.slice(0, 60).map((name) => (
          <Line key={name} title={name} onTap={() => choice.setModel(name)} />
        ))}
      </view>
    </view>
  )
}
