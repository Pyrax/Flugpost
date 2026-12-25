import { useClient, useData, useRun } from '@flugpost/app/data'
import { useAttempt, useKept } from '@flugpost/app/drafts'
import { number, plural, shortTime, t } from '@flugpost/app/language'
import type { Output } from '@flugpost/core'
import { ChevronRight, Ellipsis, Plus } from 'lucide-react'
import { useState } from 'react'
import { Button, Checkbox, Dialog, Field, Switch, useConfirm } from '../../ui/index.tsx'
import { Menu } from '../../ui/menu.tsx'
import { once } from '../../ui/once.ts'
import { Waiting } from '../../ui/Waiting.tsx'
import { isLocal, Mistake, Section, ToCopy } from './parts.tsx'

type Group = Output<'groups.list'>[number]

export function People() {
  const run = useRun()
  const { data: people } = useData('accounts.list')
  const { data: groups } = useData('groups.list')
  const { data: me } = useData('accounts.me')
  // The administrator may sit at the server itself. Others need the address that is open to them.
  const linkFor = (code: string) =>
    `${me?.address ? `${me.address}/` : location.href.replace(/#.*$/, '')}#/invite/${code}`
  const [inviting, setInviting] = useState(false)
  const [link, setLink] = useState<{ name: string; url: string }>()
  const [group, setGroup] = useState<Group | 'new'>()
  const [dialog, confirm] = useConfirm()
  if (!people || !groups) return <Waiting for={['accounts.list', 'groups.list']} />
  return (
    <>
      <Section
        title={t('People')}
        about={t(
          'Everyone has their own feeds, bookmarks and settings. Nobody sees what others read, not even you.',
        )}
      >
        {people.map((person) => (
          <div key={person.id} className="feed-row">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{person.name}</div>
              <div className="text-muted text-sm">
                {[
                  person.role === 'owner' && t('Administrator'),
                  plural(person.feeds, '{n} feed', '{n} feeds'),
                  person.hasPassword
                    ? person.usedAt && t('last here {time}', { time: shortTime(person.usedAt) })
                    : t('invitation not used yet'),
                  person.sharedTokens > 0 &&
                    t('{n} AI tokens this month', { n: number(person.sharedTokens) }),
                ]
                  .filter(Boolean)
                  .join(', ')}
              </div>
            </div>
            <Menu
              label={t('Options for {name}', { name: person.name })}
              trigger={<Ellipsis className="size-5" />}
              items={[
                {
                  label: t(
                    person.hasPassword ? 'New link to set a password' : 'New invitation link',
                  ),
                  run: async () => {
                    const result = await run('accounts.reinvite', { id: person.id })
                    if (result) setLink({ name: person.name, url: linkFor(result.code) })
                  },
                },
                {
                  label: t(
                    person.role === 'owner' ? 'Make a normal member' : 'Make an administrator',
                  ),
                  run: () =>
                    void run('accounts.setRole', {
                      id: person.id,
                      role: person.role === 'owner' ? 'member' : 'owner',
                    }),
                },
                'line',
                {
                  label: t('Remove'),
                  danger: true,
                  run: async () => {
                    const yes = await confirm({
                      title: t('Remove {name}?', { name: person.name }),
                      text: t(
                        'Their feeds, bookmarks and notes are deleted. This cannot be undone.',
                      ),
                      action: t('Remove {name}', { name: person.name }),
                    })
                    if (yes) await run('accounts.remove', { id: person.id })
                  },
                },
              ]}
            />
          </div>
        ))}
        <Button className="mt-3" onClick={() => setInviting(true)}>
          <Plus className="size-4" /> {t('Invite someone')}
        </Button>
      </Section>
      <Section
        title={t('Groups')}
        about={t(
          'A group gives its members a set of feeds. They appear in a folder with the name of the group.',
        )}
      >
        {groups.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className="feed-row w-full text-start"
            onClick={() => setGroup(entry)}
          >
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{entry.name}</span>
              <span className="block text-muted text-sm">
                {plural(entry.members.length, '{n} person', '{n} people')},{' '}
                {plural(entry.feeds.length, '{n} feed', '{n} feeds')}
              </span>
            </span>
            <ChevronRight className="size-4 flex-none opacity-50" />
          </button>
        ))}
        <Button className="mt-3" onClick={() => setGroup('new')}>
          <Plus className="size-4" /> {t('New group')}
        </Button>
      </Section>
      <Invite
        open={inviting}
        groups={groups}
        onClose={() => setInviting(false)}
        onDone={(name, code) => {
          setInviting(false)
          setLink({ name, url: linkFor(code) })
        }}
      />
      <Dialog
        title={t('Link for {name}', { name: link?.name ?? '' })}
        open={Boolean(link)}
        stays
        onClose={() => setLink(undefined)}
      >
        <p className="text-muted">
          {t('Send this link. Whoever opens it chooses a password. It works once, for 7 days.')}
        </p>
        {link && isLocal(link.url) && (
          <p role="alert" className="text-alert leading-relaxed">
            {t(
              'Only this computer can open this link, because it begins with {host}. Open Flugpost by the address that others use, or set FLUGPOST_URL on the server, and make a new one.',
              { host: new URL(link.url).host },
            )}
          </p>
        )}
        <ToCopy text={link?.url ?? ''} action={t('Copy the link')} done={t('Link copied')} />
      </Dialog>
      {group && (
        <EditGroup
          group={group === 'new' ? undefined : group}
          people={people}
          onClose={() => setGroup(undefined)}
        />
      )}
      {dialog}
    </>
  )
}

function Invite({
  open,
  groups,
  onClose,
  onDone,
}: {
  open: boolean
  groups: Group[]
  onClose: () => void
  onDone: (name: string, code: string) => void
}) {
  const client = useClient()
  const { problem, attempt, tryAgain } = useAttempt()
  const [name, setName] = useState('')
  const [owner, setOwner] = useState(false)
  const [joins, setJoins] = useState<string[]>([])
  return (
    <Dialog title={t('Invite someone')} open={open} onClose={onClose}>
      <form
        className="grid gap-3"
        onSubmit={once(() =>
          attempt(async () => {
            const { code } = await client.call('accounts.invite', {
              name,
              role: owner ? 'owner' : 'member',
              groups: joins,
            })
            setName('')
            setOwner(false)
            setJoins([])
            onDone(name, code)
          }),
        )}
      >
        <Field
          label={t('User name')}
          required
          autoComplete="off"
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            tryAgain()
          }}
        />
        {problem && <Mistake>{problem}</Mistake>}
        <Switch
          label={t('Administrator')}
          hint={t('Can invite people, assign feeds and share an AI')}
          checked={owner}
          onChange={setOwner}
        />
        {groups.length > 0 && (
          <Checks title={t('Groups')} options={groups} value={joins} onChange={setJoins} />
        )}
        <Button look="solid" type="submit" disabled={!name.trim()} className="justify-self-end">
          {t('Create the link')}
        </Button>
      </form>
    </Dialog>
  )
}

function EditGroup({
  group,
  people,
  onClose,
}: {
  group?: Group
  people: Output<'accounts.list'>
  onClose: () => void
}) {
  const run = useRun()
  const { data: list } = useData('feeds.list')
  const { value, change, forget } = useKept(group ? undefined : 'group', () => ({
    name: group?.name ?? '',
    members: group?.members ?? [],
    feeds: group?.feeds.map(({ id }) => id) ?? [],
  }))
  const [dialog, confirm] = useConfirm()
  // Nobody else can open the mailbox of this person.
  const own =
    list?.feeds.filter(({ mail }) => !mail).map(({ id, title }) => ({ id, name: title })) ?? []
  const known = new Set(own.map(({ id }) => id))
  const all = [
    ...own,
    ...(group?.feeds
      .filter(({ id }) => !known.has(id))
      .map(({ id, title }) => ({ id, name: title })) ?? []),
  ]
  return (
    <Dialog title={group?.name ?? t('New group')} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={once(async () => {
          if (!(await run('groups.save', { id: group?.id, ...value }))) return
          forget()
          onClose()
        })}
      >
        <Field
          label={t('Name')}
          required
          placeholder={t('For example Security team')}
          value={value.name}
          onChange={(event) => change({ name: event.target.value })}
        />
        <Checks
          title={t('Members')}
          options={people}
          value={value.members}
          onChange={(members) => change({ members })}
        />
        <Checks
          title={t('Feeds')}
          hint={t('Choose from the feeds you read yourself.')}
          options={all}
          value={value.feeds}
          onChange={(feeds) => change({ feeds })}
        />
        <div className="flex justify-between gap-2">
          {group ? (
            <Button
              onClick={async () => {
                const yes = await confirm({
                  title: t('Delete the group {name}?', { name: group.name }),
                  text: t('Its members lose the feeds it assigned.'),
                  action: t('Delete the group'),
                })
                if (yes && (await run('groups.remove', { id: group.id })) !== false) onClose()
              }}
            >
              {t('Delete')}
            </Button>
          ) : (
            <span />
          )}
          <Button look="solid" type="submit" disabled={!value.name.trim()}>
            {t('Save')}
          </Button>
        </div>
      </form>
      {dialog}
    </Dialog>
  )
}

function Checks({
  title,
  hint,
  options,
  value,
  onChange,
}: {
  title: string
  hint?: string
  options: { id: string; name: string }[]
  value: string[]
  onChange: (next: string[]) => void
}) {
  const [text, setText] = useState('')
  const isLong = options.length > 8
  const words = text.trim().toLowerCase()
  const shown = options.filter(({ name }) => name.toLowerCase().includes(words))
  const isAll = shown.length > 0 && shown.every(({ id }) => value.includes(id))
  return (
    <fieldset>
      <legend className="font-semibold text-[0.9375rem]">
        {title} <span className="font-normal text-muted">{value.length}</span>
      </legend>
      {hint && <p className="hint">{hint}</p>}
      {isLong && (
        <div className="mt-1.5 flex gap-2">
          <input
            type="search"
            className="input flex-1"
            aria-label={t('Search in {name}', { name: title })}
            placeholder={t('Search')}
            value={text}
            onChange={(event) => setText(event.target.value)}
            // It would save the form around it.
            onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
          />
          <Button
            onClick={() => {
              const ids = new Set(shown.map(({ id }) => id))
              const others = value.filter((id) => !ids.has(id))
              onChange(isAll ? others : [...others, ...ids])
            }}
          >
            {t(isAll ? 'None' : 'All')}
          </Button>
        </div>
      )}
      <div className="choices mt-1.5">
        {shown.map(({ id, name }) => (
          <Checkbox
            key={id}
            checked={value.includes(id)}
            onChange={(on) => onChange(on ? [...value, id] : value.filter((entry) => entry !== id))}
          >
            {name}
          </Checkbox>
        ))}
      </div>
    </fieldset>
  )
}
