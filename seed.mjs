import { DatabaseSync } from 'node:sqlite'
import { startEngine } from './apps/web/src/client/demo/seed.ts'
const bind = (v) => (typeof v === 'boolean' ? Number(v) : v ?? null)
const raw = new DatabaseSync('/tmp/seed.db')
const all = (sql, params = []) => raw.prepare(sql).all(...params.map(bind))
const db = { all: async (s, p) => all(s, p), run: async (s, p) => void all(s, p), batch: async (l) => { raw.exec('BEGIN'); for (const { sql, params } of l) all(sql, params); raw.exec('COMMIT') } }
await startEngine({ db, photo: (p) => `https://raw.githubusercontent.com/Pyrax/Flugpost/main/apps/web/src/client/demo/photos/${p}.webp`, empty: false, settings: { theme: 'altitude', mode: 'light', sounds: false } })
raw.exec("PRAGMA wal_checkpoint(TRUNCATE)")
console.log(all("select key, substr(value,1,60) v from settings"))
raw.close(); process.exit(0)
