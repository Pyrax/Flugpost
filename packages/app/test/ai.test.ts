import { expect, test } from 'vitest'
import { type AiState, aboutAi, limitReached, sharedUse } from '../src/ai.ts'

type Side = { services?: string[]; roles?: string[]; monthlyTokens?: number }
const config = ({ services = [], roles = [], monthlyTokens = 0 }: Side) => ({
  connections: services.map((id) => ({ id, name: id, isDevice: id === 'phone' })),
  roles: Object.fromEntries(roles.map((role) => [role, { connection: services[0], model: '' }])),
  monthlyTokens,
})
const stateOf = (own: Side, shared: Side = {}, used: Partial<AiState> = {}) => {
  const [mine, all] = [config(own), config(shared)]
  const ready = { ...all.roles, ...mine.roles }
  return { own: mine, shared: all, ready, used: 0, usedShared: 0, ...used } as unknown as AiState
}
const both = ['texts', 'chat']

test('says whether AI is on, whoever connected it', () => {
  const about = (own: Side, shared?: Side) => aboutAi(stateOf(own, shared), false)
  expect(about({})).toMatch(/^AI is off until you connect one/)
  expect(about({ services: ['phone'], roles: ['texts'] })).toContain('need a larger AI')
  const mine = { services: ['demo'], roles: both }
  expect(about(mine)).toBe(
    'You decide below what AI changes and which model does what. Keys stay on this device.',
  )
  expect(about(mine, { services: ['all'], roles: both })).toBe(about(mine))
  expect(about({}, { services: ['all'], roles: both })).toContain('what your administrator shares')
  // It is connected, but each of its jobs is switched off.
  expect(about({ services: ['demo'] })).toMatch(/^AI is off, because no model/)
  expect(aboutAi(stateOf(mine), true)).toContain('Keys stay on this server.')
})

test('says which limit stops the AI', () => {
  const mine = stateOf({ services: ['demo'], roles: both }, {}, { used: 1000 })
  expect(limitReached(mine, 1000)).toMatch(/^Your AI limit for this month is reached/)
  expect(limitReached(mine, 1001)).toBeUndefined()
  expect(limitReached(mine, 0)).toBeUndefined()
  // The AI of the phone costs nothing and goes on.
  const phone = stateOf({ services: ['phone'], roles: ['texts'] }, {}, { used: 1000 })
  expect(limitReached(phone, 1000)).toBeUndefined()

  const shared = { services: ['all'], roles: both, monthlyTokens: 500 }
  const used = { used: 500, usedShared: 500 }
  expect(limitReached(stateOf({}, shared, used))).toMatch(/^Your share of the AI/)
  const withOwn = stateOf({ services: ['demo'], roles: both }, shared, used)
  expect(limitReached(withOwn)).toBeUndefined()
  expect(sharedUse(withOwn)).toBe('You used 500 of your 500 tokens this month.')
})
