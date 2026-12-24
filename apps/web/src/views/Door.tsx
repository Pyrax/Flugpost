import { t } from '@flugpost/app/language'
import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { navigate, useRoute } from '../app/router.ts'
import { look } from '../app/theme.ts'
import { loadTheme } from '../themes/index.ts'
import type { ThemeModule } from '../themes/types.ts'
import { Button, Field, Loading } from '../ui/index.tsx'

export interface DoorState {
  /** Nobody has an account yet, so the first visitor creates it. */
  fresh: boolean
  /** On a public address the first account needs the code from the server log. */
  needsCode: boolean
  signedIn: boolean
}

export const askDoor = async (): Promise<DoorState> => {
  const response = await fetch('./api/door')
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}

async function send(path: string, body: object): Promise<string | undefined> {
  try {
    const response = await fetch(`./api/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (response.ok) return undefined
    return ((await response.json()) as { error?: string }).error ?? t('The server had a problem.')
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
    const response = await fetch('./api/invited', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
    return response.ok ? await response.json() : response.status === 403 ? 'used' : undefined
  } catch {
    return undefined
  }
}

/** The pages in front of the app: first setup, sign in, and the page behind an invitation link. */
export function Door({ state, onOpen }: { state: DoorState; onOpen: () => void }) {
  const route = useRoute()
  const [theme, setTheme] = useState<ThemeModule>()
  useEffect(() => {
    void loadTheme(look.get().theme).then(setTheme)
  }, [])
  const invitation = route.view === 'invite' ? route.id : undefined
  const [answer, setAnswer] = useState<Guest | 'used'>()
  useEffect(() => {
    if (invitation) void whoIs(invitation).then(setAnswer)
  }, [invitation])
  if (!theme) return <Loading />
  const { Scene } = theme
  const guest = answer === 'used' ? undefined : answer
  const enter = () => {
    navigate({ view: 'home' }, { replace: true })
    onOpen()
  }
  return (
    <div className="app" data-view="welcome" data-kind="welcome">
      <Scene view="settings" reading={false} />
      <header className="top">
        <span className="brand">Flugpost</span>
      </header>
      <main className="main page grid place-items-center">
        <div className="panel page-panel w-full max-w-md">
          {answer === 'used' && state.signedIn ? (
            <div className="grid justify-items-start gap-4">
              <h1 className="head text-3xl">{t('This link was used already')}</h1>
              <p className="text-muted">{t('You are signed in, so you do not need it.')}</p>
              <Button look="solid" onClick={enter}>
                {t('Open Flugpost')}
              </Button>
            </div>
          ) : answer === 'used' ? (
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
          ) : invitation ? (
            <Form
              title={t(guest?.isReset ? 'Choose a new password' : 'Choose your password')}
              about={
                guest?.isReset
                  ? t('For your account on this Flugpost server.')
                  : t('You were invited to this Flugpost server.')
              }
              action={t('Open Flugpost')}
              withName={false}
              name={guest?.name}
              newPassword
              onSubmit={(fields) => send('invite', { code: invitation, password: fields.password })}
              onDone={enter}
            />
          ) : state.fresh ? (
            <Form
              title={t('Welcome to Flugpost')}
              about={t('Create the first account. It can invite others later.')}
              action={t('Create the account')}
              withName
              withCode={state.needsCode}
              code={route.view === 'setup' ? route.id : undefined}
              newPassword
              onSubmit={(fields) => send('setup', fields)}
              onDone={enter}
            />
          ) : (
            <Form
              title={t('Sign in')}
              action={t('Sign in')}
              withName
              onSubmit={(fields) => send('login', fields)}
              onDone={onOpen}
            />
          )}
        </div>
      </main>
    </div>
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
  about?: ReactNode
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
  onDone: () => void
}) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState(codeFromLink)
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const error = await onSubmit({ name, password, code: withCode ? code : undefined })
    setBusy(false)
    setProblem(error)
    if (!error) onDone()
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
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      )}
      <Field
        label={t('Password')}
        type="password"
        autoComplete={newPassword ? 'new-password' : 'current-password'}
        hint={newPassword ? t('At least 10 characters') : undefined}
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
