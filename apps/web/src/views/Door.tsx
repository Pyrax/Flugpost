import { t } from '@flugpost/app/language'
import { stopIn } from '@flugpost/core/stop'
import { type FormEvent, useEffect, useState } from 'react'
import { isTouch } from '../app/platform.ts'
import { navigate, useRoute } from '../app/router.ts'
import { Button, Field, WebLink } from '../ui/index.tsx'
import { Front } from './Front.tsx'

export interface DoorState {
  /** Nobody has an account yet, so the first visitor creates it. */
  fresh: boolean
  /** On a public address the first account needs the code from the server log. */
  needsCode: boolean
  signedIn: boolean
  /** Who that is. */
  name?: string
}

export const askDoor = async (): Promise<DoorState> => {
  const response = await fetch('./api/door')
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}

const post = (path: string, body: object) =>
  fetch(`./api/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

/** Returns what went wrong. */
async function send(path: string, body: object): Promise<string | undefined> {
  try {
    const response = await post(path, body)
    if (response.ok) return undefined
    const text = await response.text()
    const stop = stopIn(text, Date.now())
    if (stop?.kind === 'limit') return (await import('@flugpost/app/stopped')).limitText(stop)
    return (JSON.parse(text) as { error?: string }).error ?? t('The server had a problem.')
  } catch {
    return t('There is no connection to your server.')
  }
}

interface Guest {
  name: string
  isReset: boolean
}

/** Whom an invitation is for. */
async function whoIs(code: string): Promise<Guest | 'used' | undefined> {
  try {
    const response = await post('invited', { code })
    return response.ok ? await response.json() : response.status === 403 ? 'used' : undefined
  } catch {
    return undefined
  }
}

/**
 * The pages in front of the app: first setup, sign in, and the page behind an invitation link. `onOpen` returns what
 * still went wrong.
 */
export function Door({
  state,
  onOpen,
}: {
  state: DoorState
  onOpen: () => Promise<string | undefined>
}) {
  const { view, id } = useRoute()
  const invitation = view === 'invite' ? id : undefined
  const [guest, setGuest] = useState<Guest | 'used'>()
  useEffect(() => {
    if (invitation) void whoIs(invitation).then(setGuest)
  }, [invitation])
  const enter = async () => {
    const problem = await onOpen()
    // Not before, or the app would show for whoever was signed in here until now.
    navigate({ view: 'home' }, { replace: true })
    return problem
  }
  const content = () => {
    if (guest === 'used' && state.signedIn)
      return (
        <div className="grid justify-items-start gap-4">
          <h1 className="head text-3xl">{t('This link was used already')}</h1>
          <p className="text-muted">{t('You are signed in, so you do not need it.')}</p>
          <Button look="solid" onClick={enter}>
            {t('Open Flugpost')}
          </Button>
        </div>
      )
    if (guest === 'used')
      return (
        <Form
          title={t('Sign in')}
          about={t(
            'This link was used already or is too old. Sign in with your password, or ask your administrator for a new link.',
          )}
          action={t('Sign in')}
          withName
          onSubmit={(fields) => send('login', fields)}
          onDone={enter}
        />
      )
    if (invitation)
      return (
        <Form
          title={t(guest?.isReset ? 'Choose a new password' : 'Choose your password')}
          about={t(
            guest?.isReset
              ? 'For your account on this Flugpost server.'
              : 'You were invited to this Flugpost server.',
          )}
          action={t('Open Flugpost')}
          withName={false}
          name={guest?.name}
          newPassword
          onSubmit={({ password }) => send('invite', { code: invitation, password })}
          onDone={enter}
        />
      )
    if (state.fresh)
      return (
        <Form
          title={t('Welcome to Flugpost')}
          about={t('Create the first account. It can invite others later.')}
          action={t('Create the account')}
          withName
          withCode={state.needsCode}
          code={view === 'setup' ? id : undefined}
          newPassword
          onSubmit={(fields) => send('setup', fields)}
          onDone={enter}
        />
      )
    return (
      <Form
        title={t('Sign in')}
        action={t('Sign in')}
        withName
        onSubmit={(fields) => send('login', fields)}
        onDone={onOpen}
      />
    )
  }
  return (
    <Front>
      <div className="panel page-panel w-full max-w-md">{content()}</div>
    </Front>
  )
}

function Form({
  title,
  about,
  action,
  withName,
  name: nameFromLink,
  withCode,
  code: codeFromLink = '',
  newPassword,
  onSubmit,
  onDone,
}: {
  title: string
  about?: string
  action: string
  withName: boolean
  /** The user name that an invitation is for. */
  name?: string
  withCode?: boolean
  /** From the link that the server printed. */
  code?: string
  newPassword?: boolean
  onSubmit: (fields: {
    name: string
    password: string
    code?: string
  }) => Promise<string | undefined>
  onDone: () => Promise<string | undefined>
}) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState(codeFromLink)
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  // A finger would bring up the keyboard with it.
  const first = isTouch() ? '' : withCode && !codeFromLink ? 'code' : withName ? 'name' : 'password'
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const error =
      (await onSubmit({ name, password, code: withCode ? code : undefined })) ?? (await onDone())
    setBusy(false)
    setProblem(error)
  }
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <div>
        <h1 className="head text-3xl">{title}</h1>
        {about && <p className="mt-1.5 text-muted">{about}</p>}
      </div>
      {withCode && (
        <Field
          label={t('Setup code')}
          hint={t('It is in the log of your server.')}
          autoComplete="off"
          autoFocus={first === 'code'}
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      )}
      {nameFromLink && (
        <Field label={t('User name')} autoComplete="username" readOnly value={nameFromLink} />
      )}
      {withName && (
        <Field
          label={t('User name')}
          autoComplete="username"
          autoCapitalize="none"
          autoFocus={first === 'name'}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      )}
      <Field
        label={t('Password')}
        type="password"
        autoComplete={newPassword ? 'new-password' : 'current-password'}
        autoFocus={first === 'password'}
        hint={
          newPassword
            ? t('At least 10 characters')
            : !about && (
                <>
                  {t('Forgotten? Ask your administrator for a link.')}{' '}
                  <WebLink
                    className="whitespace-nowrap"
                    href="https://github.com/Pyrax/Flugpost/blob/main/docs/self-hosting.md#locked-out"
                  >
                    {t('I am the administrator')}
                  </WebLink>
                </>
              )
        }
        minLength={newPassword ? 10 : undefined}
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {problem && (
        <p role="alert" className="text-alert">
          {problem}
        </p>
      )}
      <Button look="solid" type="submit" busy={busy}>
        {action}
      </Button>
    </form>
  )
}
