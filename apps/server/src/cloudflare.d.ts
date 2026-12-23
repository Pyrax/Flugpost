/** The few parts of Cloudflare's runtime that worker.ts uses. The official types replace those of browsers and Node. */
declare module 'cloudflare:workers' {
  export interface Storage {
    sql: { exec(sql: string, ...params: unknown[]): { toArray(): unknown[] } }
    transactionSync<T>(run: () => T): T
    getAlarm(): Promise<number | null>
    setAlarm(time: number): Promise<void>
  }
  export class DurableObject<Env> {
    constructor(ctx: ObjectState, env: Env)
    protected ctx: ObjectState
    protected env: Env
  }
  export interface ObjectState {
    storage: Storage
    blockConcurrencyWhile<T>(run: () => Promise<T>): Promise<T>
  }
}
