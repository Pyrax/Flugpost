import { type System, UserError } from '@flugpost/core'
import { createSession, findUser } from '@flugpost/core/accounts'

/** For an administrator who is locked out: a link with which this person chooses a new password. */
export async function resetLink(system: System, name: string, url = ''): Promise<string> {
  const user = await findUser(system, name)
  if (!user) throw new UserError(`Nobody on this server is named ${name}.`)
  const code = await createSession(system, user.id, 'invite', 'Invitation')
  return `${name} can choose a new password here within 7 days:\n${url || 'http://localhost:4400'}/#/invite/${code}`
}
