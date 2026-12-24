/** For what arrives as JSON, when nobody knows yet what is in it. */
export type Fields = Record<string, unknown>

export const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Anything else has no fields. */
export const fieldsOf = (value: unknown): Fields => (isRecord(value) ? value : {})
