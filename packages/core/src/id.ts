/** 106-bit synchronous hash (two cyrb53 rounds). Used for stable ids, never for security. */
export function hashId(input: string): string {
  return round(input, 0x9e3779b9) + round(input, 0x5f356495)
}

function round(input: string, seed: number): string {
  let a = 0xdeadbeef ^ seed
  let b = 0x41c6ce57 ^ seed
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0')
}

/** On a server, bookmarks of articles that no feed brought there are copies for one person: "article~person". */
export const copyId = (id: string, userId: string) => `${id}~${userId}`
export const realId = (id: string) => id.split('~')[0] as string
export const personOf = (id: string) => id.split('~')[1] ?? ''

let counter = 0

/** Unique id for things a user creates, such as folders and rules. */
export function newId(now: number): string {
  counter = (counter + 1) % 1296
  const random = Math.floor(Math.random() * 36 ** 8)
  return now.toString(36) + counter.toString(36).padStart(2, '0') + random.toString(36)
}
