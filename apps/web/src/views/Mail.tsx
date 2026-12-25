import { messageOf, useData } from '@flugpost/app/data'
import { plural, shortTime, t } from '@flugpost/app/language'
import { mailWindow } from '@flugpost/app/mail'
import { type Mailbox, type Sender, useMailboxForm, useMailChoice } from '@flugpost/app/mailbox'
import { toast } from '@flugpost/app/toast'
import type { Feed } from '@flugpost/core'
import { hostOf } from '@flugpost/core'
import { ExternalLink, Eye, X } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { isTouch, platform } from '../app/platform.ts'
import {
  Button,
  cx,
  Dialog,
  Field,
  Loading,
  Problem,
  Select,
  Spinner,
  WebLink,
} from '../ui/index.tsx'
import { openFeed } from './Sources.tsx'
import { Mistake } from './settings/parts.tsx'

/** Connects a mailbox, and then asks which of its emails to follow. */
export function MailWindow() {
  const now = mailWindow.use()
  const { data, error, refetch } = useData('mail.list')
  if (!now) return null
  const { feed, address } = now
  const close = () => mailWindow.set(undefined)
  const id = now.mailbox ?? feed?.mail?.mailbox ?? data?.mailboxes[0]?.id
  const mailbox = data?.mailboxes.find((one) => one.id === id)
  const isConnecting = now.isConnecting || !mailbox
  const title = isConnecting
    ? t(now.mailbox ? 'Enter the new password' : 'Connect a mailbox')
    : (feed?.title ?? t('Follow emails'))
  return (
    <Dialog title={title} open onClose={close}>
      {error && !data ? (
        <Problem error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Loading />
      ) : !data.isPossible ? (
        <p className="leading-relaxed">
          {t(
            'A page in the browser cannot open a mailbox. The apps for Linux and Android can, and so can a server of your own.',
          )}{' '}
          <WebLink href="https://github.com/Pyrax/Flugpost#get-it">{t('Get Flugpost')}</WebLink>
        </p>
      ) : isConnecting ? (
        <Connect
          known={now.mailbox ? mailbox : { address }}
          isOnServer={data.isOnServer}
          onDone={(id) => {
            // A mail server can take its time, and meanwhile the person may have closed the window.
            const isOpen = mailWindow.get() === now
            if (isOpen) mailWindow.set(now.mailbox ? undefined : { feed, mailbox: id })
            if (now.mailbox) toast(t('The new password works'))
          }}
        />
      ) : (
        <Choose
          key={mailbox.id}
          mailbox={mailbox}
          mailboxes={data.mailboxes}
          feed={feed}
          onDone={close}
        />
      )}
    </Dialog>
  )
}

function Connect({
  known,
  isOnServer,
  onDone,
}: {
  known?: Partial<Mailbox>
  isOnServer: boolean
  onDone: (id: string) => void
}) {
  const form = useMailboxForm(known, onDone)
  const { hint } = form
  // It has a certificate that it made itself, which only the app on the same computer takes, see mail.rs.
  const bridge = platform().kind === 'desktop' ? hint?.bridge : undefined
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void form.connect()
      }}
    >
      <p className="leading-relaxed">
        {t(
          'Newsletters and other emails can appear among your feeds. You choose which ones. Flugpost only reads: it never deletes, moves or answers anything, and your emails stay unread there.',
        )}
      </p>
      <Field
        label={t('Email address')}
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        disabled={Boolean(known?.id)}
        value={form.address}
        onChange={(event) => form.change({ address: event.target.value })}
      />
      {hint && (
        <p className="rounded-ui bg-raised px-4 py-3 text-[0.9375rem] leading-relaxed">
          {bridge
            ? t(
                'This mailbox needs {bridge} on this computer. Choose SSL for IMAP there. Then enter its mail server here, such as 127.0.0.1:1143, and its password.',
                { bridge },
              )
            : hint.text}
          {hint.link && (
            <WebLink className="wrap-anywhere mt-1.5 flex items-center gap-1.5" href={hint.link}>
              {t('Open {site}', { site: hostOf(hint.link) })}{' '}
              <ExternalLink className="size-4 flex-none" />
            </WebLink>
          )}
        </p>
      )}
      {!form.isClosed && (
        <Field
          label={hint?.isForApps ? t('App password') : t('Password')}
          type="password"
          autoComplete="off"
          value={form.password}
          hint={
            isOnServer
              ? t(
                  'It is kept on this server. Whoever runs the server could read it and these emails.',
                )
              : t('It stays on this device and is never synced.')
          }
          onChange={(event) => form.change({ password: event.target.value })}
        />
      )}
      <details open={form.needsServer || Boolean(bridge) || undefined}>
        <summary className="cursor-pointer text-[0.9375rem]">{t('Server and user name')}</summary>
        <div className="mt-3 grid gap-3">
          <Field
            label={t('Mail server')}
            hint={t('For IMAP over TLS. Usually found by itself.')}
            placeholder="imap.example.org"
            autoCapitalize="none"
            spellCheck={false}
            value={form.server}
            onChange={(event) => form.change({ server: event.target.value })}
          />
          <Field
            label={t('User name')}
            hint={t('Only when it is not your address.')}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={form.user}
            onChange={(event) => form.change({ user: event.target.value })}
          />
        </div>
      </details>
      {form.problem && <Mistake>{form.problem}</Mistake>}
      <Button
        look="solid"
        type="submit"
        className="justify-self-end"
        busy={form.busy}
        disabled={!form.isComplete}
      >
        {t('Connect')}
      </Button>
    </form>
  )
}

/** No mailbox has this id. */
const another = 'another'

function Choose({
  mailbox,
  mailboxes,
  feed,
  onDone,
}: {
  mailbox: Mailbox
  mailboxes: Mailbox[]
  feed?: Feed
  onDone: () => void
}) {
  const form = useMailChoice(mailbox.id, feed)
  const { choice, folders, senders } = form
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-5"
      onSubmit={async (event) => {
        event.preventDefault()
        const opened = mailWindow.get()
        const id = await form.follow()
        if (!id) return
        const isOpen = mailWindow.get() === opened
        if (isOpen) onDone()
        if (feed) toast(t('Saved'))
        else if (isOpen) openFeed(id)
        else
          toast(t('{name} is ready', { name: form.name.trim() || form.usualName }), {
            action: { label: t('Open'), run: () => openFeed(id) },
          })
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field min-w-0">
          <label htmlFor="mailbox">{t('Mailbox')}</label>
          <Select
            id="mailbox"
            value={mailbox.id}
            disabled={Boolean(feed)}
            onChange={({ target: { value } }) =>
              mailWindow.set(value === another ? { isConnecting: true } : { mailbox: value })
            }
          >
            {mailboxes.map(({ id, address }) => (
              <option key={id} value={id}>
                {address}
              </option>
            ))}
            <option value={another}>{t('Another mailbox …')}</option>
          </Select>
        </div>
        <div className="field min-w-0">
          <label htmlFor="mail-folder">{t('Folder in it')}</label>
          <Select
            id="mail-folder"
            value={choice.folder}
            onChange={(event) => form.change({ folder: event.target.value })}
          >
            {!folders?.some(({ id }) => id === choice.folder) && (
              <option value={choice.folder}>
                {choice.folder === 'INBOX' ? t('Inbox') : choice.folder}
              </option>
            )}
            {folders?.map(({ id, name }) => (
              <option key={id} value={id}>
                {id.toUpperCase() === 'INBOX' ? t('Inbox') : name}
              </option>
            ))}
          </Select>
        </div>
        {form.folderError && (
          <div className="sm:col-span-2">
            <Mistake retry={form.retry}>{messageOf(form.folderError)}</Mistake>
          </div>
        )}
      </div>
      <Words
        label={t('From')}
        placeholder={t(choice.from.length > 0 ? 'Or from …' : 'Anyone. Type a name or address.')}
        list={choice.from}
        nameOf={(address) =>
          form.found?.senders.find((sender) => sender.address === address)?.name || address
        }
        text={form.sender}
        onText={form.setSender}
        onAdd={() => form.addSender()}
        onRemove={(gone) => form.change({ from: choice.from.filter((one) => one !== gone) })}
      >
        {(choice.from.length === 0 || form.sender || form.isPart) && (
          <Senders senders={senders} onChoose={form.addSender} />
        )}
      </Words>
      <Words
        label={t('With these words in the subject')}
        placeholder={t(choice.subject.length > 0 ? 'Or with …' : 'Any subject')}
        list={choice.subject}
        text={form.words}
        onText={form.setWords}
        onAdd={form.addWords}
        onRemove={(gone) => form.change({ subject: choice.subject.filter((one) => one !== gone) })}
      />
      <Preview form={form} isNew={!feed || form.isChanged} />
      {!feed && (
        <Field
          label={t('Name of the feed')}
          placeholder={form.usualName}
          maxLength={200}
          value={form.name}
          onChange={(event) => form.setName(event.target.value)}
        />
      )}
      {form.isChanged && (
        <p className="text-[0.9375rem] text-muted">
          {t('Emails that no longer fit leave the feed, except those with a bookmark or note.')}
        </p>
      )}
      {form.problem && <Mistake>{form.problem}</Mistake>}
      <Button
        look="solid"
        type="submit"
        className="justify-self-end"
        busy={form.busy}
        disabled={Boolean(form.error)}
      >
        {feed ? t('Save') : t('Follow')}
      </Button>
    </form>
  )
}

/** Several words or names, one of which is enough. Enter adds what was typed. */
function Words({
  label,
  placeholder,
  list,
  nameOf = (entry) => entry,
  text,
  onText,
  onAdd,
  onRemove,
  children,
}: {
  label: string
  placeholder: string
  list: string[]
  nameOf?: (entry: string) => string
  text: string
  onText: (text: string) => void
  onAdd: () => void
  onRemove: (entry: string) => void
  children?: ReactNode
}) {
  const id = useId()
  /** The arrows lead from the field into the list below it, and back. */
  const move = (event: React.KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('input, [data-sender]')]
    const next = step && all[all.indexOf(event.target as HTMLElement) + step]
    if (!next) return
    event.preventDefault()
    next.focus()
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the field and the list
    <div className="field" onKeyDown={move}>
      <label htmlFor={id}>{label}</label>
      {list.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {list.map((entry) => (
            <li key={entry} className="chosen" title={entry}>
              <span className="truncate">{nameOf(entry)}</span>
              <button
                type="button"
                aria-label={t('Remove {name}', { name: nameOf(entry) })}
                onClick={() => onRemove(entry)}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        className="input"
        placeholder={placeholder}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        value={text}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || !text.trim()) return
          event.preventDefault()
          onAdd()
        }}
      />
      {children}
    </div>
  )
}

/** Who wrote to this folder lately, to choose with one tap. */
function Senders({
  senders,
  onChoose,
}: {
  senders: Sender[]
  onChoose: (address: string) => void
}) {
  if (senders.length === 0) return null
  return (
    <ul
      aria-label={t('Recent senders')}
      className="max-h-52 overflow-y-auto rounded-ui border border-line"
    >
      {senders.slice(0, 40).map(({ address, name, count }, index) => (
        <li key={address} className="border-line not-first:border-t">
          <button
            type="button"
            className="flex w-full items-center gap-3 px-3 py-2 text-start -outline-offset-2 hover:bg-raised"
            data-sender
            // Tab stops at the first one only, and the arrows lead to the others.
            tabIndex={index > 0 ? -1 : 0}
            onClick={({ currentTarget }) => {
              onChoose(address)
              // The list is gone with that. A finger would bring up the keyboard.
              if (!isTouch()) currentTarget.closest('.field')?.querySelector('input')?.focus()
            }}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.9375rem]">{name || address}</span>
              {name && <span className="block truncate text-muted text-sm">{address}</span>}
            </span>
            <span className="flex-none text-muted text-sm tabular-nums">
              {plural(count, '{n} email', '{n} emails')}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The newest emails that the feed would have. */
function Preview({
  form: { found, error, isLooking, isPart, retry },
  isNew,
}: {
  form: Pick<ReturnType<typeof useMailChoice>, 'found' | 'error' | 'isLooking' | 'isPart' | 'retry'>
  /** The feed begins with these emails. */
  isNew: boolean
}) {
  if (error) return <Mistake retry={retry}>{messageOf(error)}</Mistake>
  return (
    <section
      aria-label={t('Preview')}
      aria-busy={isLooking}
      className="grid min-h-24 content-start gap-2 rounded-ui bg-raised px-4 py-3"
    >
      <p className="flex items-center gap-2 text-muted text-sm" role="status">
        {isLooking ? <Spinner /> : <Eye aria-hidden className="size-4" />}
        {!found
          ? t('Looking into the mailbox')
          : found.found === 0
            ? t(
                isPart
                  ? 'No email fits yet.'
                  : 'No email fits yet. New ones appear as soon as they arrive.',
              )
            : plural(found.found, '{n} email fits', '{n} emails fit')}
      </p>
      {isPart && (
        <p className="text-sm">
          {t('Choose the sender from the list, or type a whole address or domain.')}
        </p>
      )}
      {found && isNew && found.found > found.atFirst && (
        <p className="text-muted text-sm">
          {t('The feed begins with the newest {n}.', { n: found.atFirst })}
        </p>
      )}
      {found && found.emails.length > 0 && (
        <ul className={cx('grid gap-1.5 transition-opacity', isLooking && 'opacity-50')}>
          {found.emails.map(({ subject, from, sentAt }) => (
            <li key={`${sentAt} ${subject}`} className="min-w-0 text-[0.9375rem]">
              <span className="block truncate font-medium" dir="auto">
                {subject || t('Without a subject')}
              </span>
              <span className="block truncate text-muted text-sm">
                {from} · {shortTime(sentAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
