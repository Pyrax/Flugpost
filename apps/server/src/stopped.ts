import { type Stop, stopOf } from '@flugpost/core/stop'

const texts: Record<Stop['kind'], string> = {
  full: 'The disk of the server is full. Its administrator has to free some space.',
  limit:
    'This server has reached the limit that Cloudflare has for a day. It goes on at midnight UTC.',
  damaged: 'The database of the server is damaged. Its administrator has to bring back a backup.',
}

/**
 * The answer while the database takes or gives nothing, so that pages and apps can say why, and when it goes on. Empty
 * for every other problem. They read `stopped`, see stopIn. The text is for scripts and for older apps.
 */
export function answerStop(error: unknown, now = Date.now()): Response | undefined {
  const stopped = stopOf(error, now)
  if (!stopped) return undefined
  const { kind, until } = stopped
  return Response.json(
    { error: texts[kind], stopped },
    {
      status: 503,
      headers: until ? { 'Retry-After': String(Math.ceil((until - now) / 1000)) } : {},
    },
  )
}
