// Writes the invented news of the demo into a database for the emulator.
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'

// What Vite and a browser would give to the demo.
const site = 'http://10.0.2.2:8081'
globalThis.document = { baseURI: `${site}/` }
globalThis.location = { origin: site }
globalThis.photos = new Proxy({}, { get: (_, file) => file.replace('./photos/', '/photo/') })
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context)
    if (!url.endsWith('/demo/seed.ts')) return loaded
    const source = String(loaded.source).replace(/import\.meta\.glob.*/, 'globalThis.photos')
    return { ...loaded, source }
  },
})
const { openDemo } = await import('../../web/src/client/demo/seed.ts')

const file = process.argv[2]
const raw = new DatabaseSync(file)
const bind = (value) => (typeof value === 'boolean' ? Number(value) : (value ?? null))
const all = (sql, params = []) => raw.prepare(sql).all(...params.map(bind))
const db = {
  all: async (sql, params) => all(sql, params),
  run: async (sql, params) => void all(sql, params),
  batch: async (list) => {
    raw.exec('BEGIN')
    for (const { sql, params } of list) all(sql, params)
    raw.exec('COMMIT')
  },
}
const demo = await openDemo(db)
await demo.fill()
await demo.client.call('settings.update', {
  theme: 'altitude',
  mode: 'light',
  sounds: false,
  // Otherwise nothing is told in the night, and the emulators live in London.
  notifications: { quiet: false },
})
// The same with a feed that is due and takes its time, and with nothing else to tell about.
if (process.argv[3])
  raw.exec(`UPDATE feeds SET fetch_url = 'http://10.0.2.2:8083/feed.xml', next_fetch_at = 0 WHERE title = 'Orbit Report';
    UPDATE notices SET status = 'seen'`)
const { n } = raw.prepare('SELECT count(*) AS n FROM articles').get()
if (n < 50) throw new Error(`only ${n} articles`)
raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
raw.close()
process.exit(0)
