import { formOf, parsed } from '../connectors/request.ts'
import { type Context, UserError } from '../context.ts'
import type { Cloud, Tokens } from './types.ts'

/** Everything that Google, Dropbox and Microsoft may answer to a question about a sign-in. */
interface Answer {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  scope?: string
  error?: string
  error_description?: string
  device_code?: string
  user_code?: string
  verification_url?: string
  verification_uri?: string
  interval?: number
}

export async function post(
  { http }: Context,
  name: string,
  url: string,
  values: Record<string, string | undefined>,
): Promise<Answer> {
  const response = await http(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formOf(
      Object.fromEntries(
        Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1])),
      ),
    ),
  })
  // A refusal has a reason in it. A page with an error is only a service that is down.
  if (response.status >= 500 || !response.text.trimStart().startsWith('{'))
    throw new UserError(`${name} has a problem at the moment (error ${response.status}).`, 503)
  return parsed<Answer>(response)
}

/** The new tokens. A provider that sends no new refresh token means the old one to be kept. */
export function tokensOf(
  { now }: Context,
  { access_token: access, refresh_token, expires_in = 3600 }: Answer,
  old?: string,
): Tokens | undefined {
  const refresh = refresh_token ?? old
  return access && refresh ? { access, refresh, until: now() + expires_in * 1000 } : undefined
}

/** The person took the permission back, it ran out, or this build has another registration than the one before. */
const isOver = (error = '') =>
  /^(invalid_grant|unauthorized_client|interaction_required|consent_required)$/.test(error)

export const refused = (name: string, { error, error_description: why }: Answer) =>
  new UserError(
    `${name} refused the sign-in${why || error ? `: ${(why || error)?.split(/[\r\n]/)[0]}` : '.'}`,
  )

interface Endpoints {
  name: string
  codes: string
  tokens: string
  scope: string
}

/**
 * Signing in with a short code that the person types on a page of the provider. It works the same on computers, phones
 * and servers, because no address has to lead back into the app.
 */
export const withCode = ({
  name,
  codes,
  tokens,
  scope,
}: Endpoints): Pick<Cloud, 'start' | 'finish' | 'renew'> => ({
  async start(context, { id }) {
    const answer = await post(context, name, codes, { client_id: id, scope })
    const { device_code: key, user_code: code, interval = 5, expires_in: seconds = 900 } = answer
    const url = answer.verification_url ?? answer.verification_uri
    if (!key || !code || !url) throw refused(name, answer)
    return { key, code, url, interval, until: context.now() + seconds * 1000 }
  },
  async finish(context, { id, secret }, { key }) {
    const answer = await post(context, name, tokens, {
      client_id: id,
      client_secret: secret,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: key,
    })
    if (answer.error === 'authorization_pending') return 'waiting'
    if (answer.error === 'slow_down') return 'slower'
    if (/^(access_denied|authorization_declined)$/.test(answer.error ?? ''))
      throw new UserError(`You said no on the page of ${name}. Nothing was connected.`)
    if (/^(expired_token|bad_verification_code|invalid_grant)$/.test(answer.error ?? ''))
      throw new UserError('This code is too old. Start again.')
    const result = tokensOf(context, answer)
    if (!result) throw refused(name, answer)
    return result
  },
  renew: (context, { id, secret }, refresh) =>
    renew(context, name, tokens, {
      client_id: id,
      client_secret: secret,
      refresh_token: refresh,
    }),
})

export async function renew(
  context: Context,
  name: string,
  url: string,
  values: Record<string, string | undefined> & { refresh_token: string },
): Promise<Tokens | undefined> {
  const answer = await post(context, name, url, { grant_type: 'refresh_token', ...values })
  if (isOver(answer.error)) return undefined
  const result = tokensOf(context, answer, values.refresh_token)
  if (!result) throw refused(name, answer)
  return result
}
