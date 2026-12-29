import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { themes } from '../../themes/src/index.ts'
import { migrations } from '../src/schema.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { setup } from './setup.ts'

/**
 * Every device has taken the steps of its version, and takes only the ones after them when it is updated. If one of
 * them changed, its database would lack that change, and the app might not open any more. A new step goes to the end,
 * here as well: npx vitest run packages/core/test/schema.test.ts -u
 */
test('no step of the database changes once devices may have taken it', () => {
  const marks = migrations.map((step) =>
    createHash('sha256').update(step.join('\n')).digest('hex').slice(0, 8),
  )
  expect(marks.join(' ')).toMatchInlineSnapshot(
    `"c5a687b1 1bd9c344 58f73dc1 65bf3fd1 f527d1b9 c86b51a9 82901f38 9b1d42b0 96082f0a f7e6b7d8 6adfe3d1 6a3ef0bd 89fe66b3 3493d7de b482ddf1 ca6d437d 85a9aa98 65ae8df7 3b783290 d372d0f4 3f20df4a c25e70b7 c5427e1d edd67c3f 090de5f1 c8d8a0ad a8f79b6c a069746f d9379ec0 97fc1f2d b454f2d7 f208daf8 ca1060f7 a1505544"`,
  )
})

test('an update leaves everybody the theme that they know', async () => {
  const db = openNodeDb(':memory:')
  const step = migrations.findIndex((statements) => statements.join().includes('altitude'))
  for (const sql of migrations.slice(0, step).flat()) await db.run(sql)
  await db.run('CREATE TABLE schema_version (version INTEGER NOT NULL)')
  await db.run('INSERT INTO schema_version (version) VALUES (?)', [step])
  await db.run(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES ('local', 'mode', '"dark"', 5),
      ('ann', 'mode', '"dark"', 5), ('ann', 'theme', '"nord"', 5)`,
  )
  const { client, engine } = await setup({}, {}, undefined, db)
  const themeOf = async (one: typeof client) => (await one.call('settings.get', {})).theme
  expect(await themeOf(client)).toBe('altitude')
  expect(await themeOf(engine.client('ann'))).toBe('nord')
  // Whoever is new begins with the one that the screens show until they know the settings.
  expect(await themeOf(engine.client('ben'))).toBe(themes[0]?.id)
  expect(await themeOf((await setup()).client)).toBe(themes[0]?.id)
})
