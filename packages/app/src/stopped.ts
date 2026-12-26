import type { Stop } from '@flugpost/core/stop'
import { clock, t } from './language.ts'

/** Why nothing new comes, what still works, and when it goes on or who can help. */
export function stopText({ kind, until = 0 }: Stop, isServer: boolean, isBrowser = false): string {
  if (kind === 'limit')
    return t(
      'Your server has reached the limit that Cloudflare has for a day. You can read what is here, and new articles come again at {time}.',
      { time: clock(until) },
    )
  if (kind === 'damaged')
    return t(
      isServer
        ? 'Some of the data on your server is damaged. The person who looks after it can bring back a backup.'
        : isBrowser
          ? 'Some of your data in this browser is damaged. Delete it and begin anew. If you sync, your feeds, bookmarks and notes come back.'
          : 'Some of your data on this device is damaged. Flugpost can save the rest.',
    )
  return t(
    isServer
      ? 'The disk of your server is full. You can read what is here, but nothing new is kept until there is room again.'
      : isBrowser
        ? 'The browser gives Flugpost no more room. You can read what is here, but nothing new is kept until you free some space.'
        : 'This device is full. You can read what is here, but nothing new is kept until you free some space.',
  )
}

/** Where there is nothing to read, such as on the page to sign in. */
export const limitText = ({ until = 0 }: Stop) =>
  t('Your server has reached the limit that Cloudflare has for a day. Try it again at {time}.', {
    time: clock(until),
  })

/** What came of deleting old articles for more room, on this device or on the server. */
export function tidyText({ deleted, isFull }: { deleted: number; isFull: boolean }): string {
  if (!isFull) return t('There is room for new articles again.')
  return deleted > 0
    ? t('That was not enough. Something else has to go as well.')
    : t('There was nothing to delete, or not even room for that. Something else has to go first.')
}
