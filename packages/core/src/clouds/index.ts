import { detailOf } from '../connectors/request.ts'
import { type Context, UserError } from '../context.ts'
import type { HttpResponse } from '../http.ts'
import { dropbox } from './dropbox.ts'
import { google } from './google.ts'
import { onedrive } from './onedrive.ts'
import type { Call, Cloud, CloudKind, Registration, SharedFolder, Tokens } from './types.ts'

export const clouds: Record<CloudKind, Cloud> = { drive: google, dropbox, onedrive }

export function registrationOf({ host }: Context, kind: CloudKind): Registration {
  const registration = host.clouds?.[kind]
  if (registration) return registration
  throw new UserError(`This version of Flugpost was built without ${clouds[kind].name}.`)
}

/** Nothing helps but the person, who has to sign in once more. */
export class SignedOutError extends UserError {}

/** Only the person can make room. */
export class FullError extends UserError {}

/** Nobody can do anything until a certain time. */
export class LimitError extends UserError {
  readonly until: number
  constructor(message: string, until: number) {
    super(message, 503)
    this.until = until
  }
}

/** Opens the folder of Flugpost. `keep` gets new tokens, because some providers replace them every time. */
export async function openCloud(
  context: Context,
  kind: CloudKind,
  tokens: Tokens,
  keep: (tokens: Tokens) => Promise<void>,
): Promise<SharedFolder> {
  const cloud = clouds[kind]
  const registration = registrationOf(context, kind)
  // Connected by an earlier version, which kept something else.
  if (!tokens?.refresh) throw new SignedOutError(`${cloud.name} wants you to sign in again.`)
  let current = tokens
  const renew = async () => {
    const next = await cloud.renew(context, registration, current.refresh)
    if (!next) throw new SignedOutError(`${cloud.name} wants you to sign in again.`)
    current = next
    await keep(next)
  }
  if (current.until < context.now() + 60_000) await renew()
  const call: Call = async (url, options = {}, expected = []) => {
    const send = () =>
      context.http(url, {
        ...options,
        headers: { ...options.headers, Authorization: `Bearer ${current.access}` },
      })
    let response = await send()
    if (response.status === 401) {
      await renew()
      response = await send()
    }
    if (response.ok || expected.includes(response.status)) return response
    throw refusal(cloud.name, response)
  }
  return cloud.folder(call)
}

function refusal(name: string, { status, text }: HttpResponse): UserError {
  if (
    status === 507 ||
    /quota_?exceeded|quotaLimitReached|insufficient_?s(pace|torage)/i.test(text)
  )
    return new FullError(`${name} is full. Make some room there.`)
  if (status === 429 || status >= 500)
    return new UserError(`${name} has a problem at the moment. Flugpost tries again later.`)
  return new UserError(`${name} answered with error ${status}${detailOf(text)}`)
}
