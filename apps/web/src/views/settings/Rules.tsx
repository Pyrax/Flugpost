import { t } from '@flugpost/app/language'
import {
  perDayChoices,
  type RuleKind,
  ruleAbout,
  ruleKinds,
  useRuleActions,
  useRuleForm,
  useRules,
} from '@flugpost/app/rules'
import { useSettings } from '@flugpost/app/settings'
import { toast } from '@flugpost/app/toast'
import type { Article, Rule } from '@flugpost/core'
import { BellRing, Ellipsis, Plus } from 'lucide-react'
import { useState } from 'react'
import { platform } from '../../app/platform.ts'
import {
  Button,
  Checkbox,
  Choice,
  cx,
  Dialog,
  Field,
  Segments,
  TextArea,
  useConfirm,
} from '../../ui/index.tsx'
import { Menu } from '../../ui/menu.tsx'
import { Section } from './parts.tsx'

/** Asks the browser or Android for permission and explains what to do when it says no. */
export async function askToNotify(): Promise<boolean> {
  if (await platform().mayNotify()) return true
  // Where they are not possible at all, the settings say what to do instead.
  if (platform().noticeState() !== 'never')
    toast(
      t(
        platform().kind === 'phone'
          ? 'Android blocks notifications of this app. Allow them in its settings.'
          : 'The browser blocks notifications for this page. Allow them in its settings.',
      ),
      { tone: 'error' },
    )
  return false
}

/** Opens when someone starts a rule from an article. */
export function RuleAboutArticle() {
  const now = ruleAbout.use()
  if (!now) return null
  return <EditRule kind={now.kind} about={now.article} onClose={() => ruleAbout.set(undefined)} />
}

export function Rules({ kind }: { kind: RuleKind }) {
  const rules = useRules(kind)
  const actions = useRuleActions()
  const [editing, setEditing] = useState<Rule | 'new'>()
  const [dialog, confirm] = useConfirm()
  const text = ruleKinds[kind]
  const { settings } = useSettings()
  const { quiet, alertsAnytime, quietFrom: from, quietTo: to } = settings?.notifications ?? {}
  const waits = kind === 'alert' && quiet && !alertsAnytime
  return (
    <Section
      title={t(text.title)}
      about={`${t(text.about)}${waits ? ` ${t('Between {from} and {to} they wait, see Quiet hours below.', { from: from ?? '', to: to ?? '' })}` : ''}`}
    >
      {rules?.map(({ rule, about }) => (
        <div key={rule.id} className={cx('feed-row', !rule.enabled && 'opacity-60')}>
          <button
            type="button"
            className="min-w-0 flex-1 text-start"
            onClick={() => setEditing(rule)}
          >
            <span className="block font-medium">{rule.name}</span>
            <span className="block text-muted text-sm">{about}</span>
          </button>
          <Menu
            label={t('Options for {name}', { name: rule.name })}
            trigger={<Ellipsis className="size-5" />}
            items={[
              { label: t('Edit'), run: () => setEditing(rule) },
              {
                label: t(rule.enabled ? 'Pause' : 'Switch on'),
                run: () => void actions.pause(rule),
              },
              {
                label: t('Delete'),
                danger: true,
                run: async () => {
                  if (
                    await confirm({
                      title: t('Delete {name}?', { name: rule.name }),
                      action: t('Delete'),
                    })
                  )
                    await actions.remove(rule)
                },
              },
            ]}
          />
        </div>
      ))}
      <Button className="mt-3" onClick={() => setEditing('new')}>
        {kind === 'alert' ? <BellRing className="size-4" /> : <Plus className="size-4" />}{' '}
        {t(text.add)}
      </Button>
      {editing && (
        <EditRule
          kind={kind}
          rule={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
        />
      )}
      {dialog}
    </Section>
  )
}

function EditRule({
  kind,
  rule,
  about,
  onClose,
}: {
  kind: RuleKind
  rule?: Rule
  about?: Article
  onClose: () => void
}) {
  const form = useRuleForm(kind, rule, about)
  const { words, where, change } = form
  const { settings } = useSettings()
  const channels = settings?.notifications.channels
  return (
    <Dialog title={rule ? rule.name : t(ruleKinds[kind].add)} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!(await form.save())) return
          onClose()
          if (kind === 'alert' && channels?.includes('app')) await askToNotify()
        }}
      >
        <Field
          label={t('Words')}
          placeholder={t('For example {words}', { words: t(ruleKinds[kind].example) })}
          hint={
            form.problem ? (
              <span className="text-alert">{form.problem}</span>
            ) : (
              <>
                {form.found || t('Separate several with commas. A word also finds its plural.')}
                {form.found && form.question.trim() && (
                  <> {t('The AI has not read them yet. It answers when the next one arrives.')}</>
                )}
              </>
            )
          }
          aria-invalid={Boolean(form.problem)}
          value={form.terms}
          onChange={(event) => change({ terms: event.target.value })}
        />
        {form.topics.length > 0 && (
          <div className="-mt-1 flex flex-wrap gap-2">
            {form.topics.map(({ word, on, toggle }) => (
              <button
                key={word}
                type="button"
                aria-pressed={on}
                className={cx('topic topic-small', on && 'topic-on')}
                onClick={toggle}
              >
                {word}
              </button>
            ))}
          </div>
        )}
        {words.length > 1 && (
          <Segments
            label={t('Match')}
            value={form.match}
            options={[
              ['any', t('One of them')],
              ['all', t('All of them')],
            ]}
            onChange={(match) => change({ match })}
            className="justify-self-start"
          />
        )}
        {form.canAsk && (
          <TextArea
            label={t('Question for the AI')}
            hint={t(
              'The alert is sent only when the AI answers yes. It only reads articles with one of the words above.',
            )}
            placeholder={t('For example: Does this affect servers that run Debian?')}
            value={form.question}
            onChange={(event) => change({ question: event.target.value })}
          />
        )}
        {about ? (
          <Segments
            label={t('Where')}
            value={where.length === 0 ? 'all' : 'here'}
            options={[
              ['all', t('In every feed')],
              ['here', t('Only in {name}', { name: about.feedTitle })],
            ]}
            onChange={(place) => change({ where: place === 'here' ? [about.feedId] : [] })}
            className="justify-self-start"
          />
        ) : (
          <details open={where.length > 0}>
            <summary className="cursor-pointer font-semibold text-[0.9375rem]">
              {where.length === 0 ? t('In every feed') : t('Only in chosen feeds')}
            </summary>
            <div className="mt-2 grid max-h-56 gap-1 overflow-y-auto rounded-ui border border-line p-3">
              {form.places.map(({ id, name, isFolder }) => (
                <Checkbox
                  key={id}
                  checked={where.includes(id)}
                  onChange={(on) =>
                    change({ where: on ? [...where, id] : where.filter((entry) => entry !== id) })
                  }
                >
                  <span className={cx(isFolder && 'font-semibold')}>{name}</span>
                </Checkbox>
              ))}
            </div>
          </details>
        )}
        {kind === 'alert' && (
          <Choice
            label={t('At most each day')}
            hint={t('More matches wait under Alerts.')}
            value={form.perDay}
            options={perDayChoices}
            onChange={(perDay) => change({ perDay })}
          />
        )}
        <Field
          label={t('{label} (optional)', { label: t('Name') })}
          placeholder={form.usualName}
          value={form.name}
          maxLength={80}
          onChange={(event) => change({ name: event.target.value })}
        />
        <Button look="solid" type="submit" busy={form.busy} className="justify-self-end">
          {t('Save')}
        </Button>
      </form>
    </Dialog>
  )
}
