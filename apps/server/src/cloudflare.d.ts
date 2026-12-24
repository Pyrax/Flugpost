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
declare module 'cloudflare:sockets' {
  export function connect(
    server: { hostname: string; port: number },
    options: { secureTransport: 'on' },
  ): {
    readable: ReadableStream<Uint8Array>
    writable: WritableStream<Uint8Array>
    /** Fails when nobody answers or when the server cannot prove who it is. */
    opened: Promise<unknown>
    close(): Promise<void>
  }
}
