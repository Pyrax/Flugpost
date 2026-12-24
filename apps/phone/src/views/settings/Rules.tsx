import { useData } from '@flugpost/app/data'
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
import type { Article, Rule } from '@flugpost/core'
import { BellRing, Check, ChevronDown, ChevronUp, Ellipsis, Plus } from 'lucide'
import { useEffect, useState } from 'react'
import { askToNotify } from '../../allow.ts'
import { goBack, navigate } from '../../router.ts'
import { Choice, Page } from '../../ui/form.tsx'
import {
  Button,
  cx,
  Field,
  Group,
  Icon,
  IconButton,
  Loading,
  Segments,
  Tap,
} from '../../ui/index.tsx'
import { ask, openSheet } from '../../ui/sheet.tsx'
import { Chip } from '../Discover.tsx'

export function Rules({ kind }: { kind: RuleKind }) {
  const rules = useRules(kind)
  const actions = useRuleActions()
  const text = ruleKinds[kind]
  const edit = (rule?: Rule) =>
    navigate({ view: 'settings', id: `rule ${kind}${rule ? ` ${rule.id}` : ''}` })
  const options = (rule: Rule) =>
    openSheet({
      title: rule.name,
      items: [
        { label: t('Edit'), run: () => edit(rule) },
        {
          label: rule.enabled ? t('Pause') : t('Switch on'),
          run: () => void actions.pause(rule),
        },
        {
          label: t('Delete'),
          danger: true,
          run: () =>
            ask(t('Delete {name}?', { name: rule.name }), t(text.about), {
              label: t('Delete'),
              danger: true,
              run: () => void actions.remove(rule),
            }),
        },
      ],
    })
  return (
    <Group title={t(text.title)} about={t(text.about)}>
      {rules?.map(({ rule, about }) => (
        <view
          key={rule.id}
          className={cx(
            'flex flex-row items-center border-line border-b',
            !rule.enabled && 'opacity-50',
          )}
        >
          <Tap
            onTap={() => edit(rule)}
            onHold={() => options(rule)}
            className="flex min-w-0 flex-1 flex-col gap-0.5 py-3"
          >
            <text className="font-strong text-base text-ink leading-snug">{rule.name}</text>
            <text className="text-muted text-sm leading-snug">{about}</text>
          </Tap>
          <IconButton
            icon={Ellipsis}
            color="muted"
            label={t('Options for {name}', { name: rule.name })}
            onTap={() => options(rule)}
          />
        </view>
      ))}
      <view className="flex flex-row pt-3">
        <Button icon={kind === 'alert' ? BellRing : Plus} onTap={() => edit()}>
          {t(text.add)}
        </Button>
      </view>
    </Group>
  )
}

export const Filters = () => (
  <>
    <Rules kind="mute" />
    <Rules kind="save" />
  </>
)

export function EditRule({ kind, id }: { kind: RuleKind; id?: string }) {
  const { data: rules } = useData('rules.list')
  const { data: feeds } = useData('feeds.list')
  const rule = rules?.find((entry) => entry.id === id)
  const about = ruleAbout.use()
  useEffect(() => () => ruleAbout.set(undefined), [])
  return (
    <Page title={rule ? rule.name : t(ruleKinds[kind].add)}>
      {rules && feeds ? <Form kind={kind} rule={rule} about={about?.article} /> : <Loading />}
    </Page>
  )
}

function Form({ kind, rule, about }: { kind: RuleKind; rule?: Rule; about?: Article }) {
  const form = useRuleForm(kind, rule, about)
  const { words, where, change } = form
  const [open, setOpen] = useState(where.length > 0)
  return (
    <view className="flex flex-col gap-6 px-5 pt-6">
      <Field
        label={t('Words')}
        placeholder={t('For example {words}', { words: t(ruleKinds[kind].example) })}
        hint={form.found || t('Separate several with commas.')}
        problem={form.problem}
        value={form.terms}
        onChange={(terms) => change({ terms })}
      />
      {form.topics.length > 0 ? (
        <view className="-mt-2 flex flex-row flex-wrap gap-2">
          {form.topics.map(({ word, on, toggle }) => (
            <Chip key={word} label={word} on={on} mark onTap={toggle} />
          ))}
        </view>
      ) : null}
      {words.length > 1 ? (
        <Segments
          value={form.match}
          options={[
            ['any', t('One of them')],
            ['all', t('All of them')],
          ]}
          onChange={(match) => change({ match })}
        />
      ) : null}
      {form.canAsk ? (
        <Field
          label={t('Question for the AI')}
          hint={t(
            'The alert is sent only when the AI answers yes. It only reads articles with one of the words above.',
          )}
          placeholder={t('For example: Does this affect servers that run Debian?')}
          lines={2}
          value={form.question}
          onChange={(question) => change({ question })}
        />
      ) : null}
      <view className="flex flex-col">
        <Tap
          onTap={() => setOpen(!open)}
          className="flex flex-row items-center gap-3 border-line border-y py-3"
        >
          <text className="flex-1 text-base text-ink">
            {where.length === 0 ? t('In every feed') : t('Only in chosen feeds')}
          </text>
          <Icon icon={open ? ChevronUp : ChevronDown} color="muted" size={18} />
        </Tap>
        {open
          ? form.places.map(({ id, name, isFolder }) => {
              const isOn = where.includes(id)
              return (
                <Tap
                  key={id}
                  chosen={isOn}
                  onTap={() =>
                    change({ where: isOn ? where.filter((entry) => entry !== id) : [...where, id] })
                  }
                  className="flex flex-row items-center gap-3 border-line border-b py-2.5 pl-3"
                >
                  <text
                    className={cx('min-w-0 flex-1 text-base text-ink', isFolder && 'font-strong')}
                    text-maxline="1"
                  >
                    {name}
                  </text>
                  {isOn ? <Icon icon={Check} color="accent" size={18} /> : null}
                </Tap>
              )
            })
          : null}
        {kind === 'alert' ? (
          <Choice
            title={t('At most each day')}
            about={t('More matches wait under Alerts.')}
            value={form.perDay}
            options={perDayChoices}
            onChange={(perDay) => change({ perDay })}
          />
        ) : null}
      </view>
      <Field
        label={t('{label} (optional)', { label: t('Name') })}
        placeholder={form.usualName}
        value={form.name}
        onChange={(name) => change({ name })}
      />
      <Button
        look="solid"
        busy={form.busy}
        onTap={async () => {
          if (!(await form.save())) return
          if (kind === 'alert') await askToNotify()
          goBack()
        }}
      >
        {t('Save')}
      </Button>
    </view>
  )
}
