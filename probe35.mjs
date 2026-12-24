// Only for the second phone of the lab: says how long the question for a place takes.
import { readFileSync, writeFileSync } from 'node:fs'
const path = 'apps/phone/src/ui/measure.ts'
const text = readFileSync(path, 'utf8').replace('export const rectOf =', 'const askRect =')
writeFileSync(path, `${text}
export const rectOf = async (id: string) => {
  const start = Date.now()
  const rect = await askRect(id)
  console.log('PLACE', id, Date.now() - start, JSON.stringify(rect ?? null))
  return rect
}
`)
