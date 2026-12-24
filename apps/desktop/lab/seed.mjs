// Writes the invented news of the demo into a database for the emulator.
import { DatabaseSync } from 'node:sqlite'
import { startEngine } from '../../web/src/client/demo/seed.ts'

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
await startEngine({
  db,
  photo: (name) => `http://10.0.2.2:8081/photo/${name}.webp`,
  empty: false,
  settings: { theme: 'altitude', mode: 'light', sounds: false },
})
// The same with a feed that is due and takes its time, and with nothing else to tell about.
if (process.argv[3])
  raw.exec(`UPDATE feeds SET fetch_url = 'http://10.0.2.2:8083/feed.xml', next_fetch_at = 0 WHERE title = 'Orbit Report';
    UPDATE notices SET status = 'seen'`)
raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
raw.close()
process.exit(0)
