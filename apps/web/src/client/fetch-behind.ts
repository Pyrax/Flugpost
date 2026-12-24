type Invoke = (command: string, args: unknown) => Promise<unknown>
interface Init {
  method?: string
  headers?: HeadersInit
  body?: BodyInit | null
}

/** Without a window there is no plugin for the network, see src/background.rs in apps/desktop. */
export const fetchBehind =
  (invoke: Invoke) =>
  async (url: string | URL | Request, { method = 'GET', headers, body }: Init = {}) => {
    const answer = (await invoke('fetch', {
      url: String(url),
      method,
      // An empty header means that there should be none.
      headers: [...new Headers(headers)].filter(([, value]) => value),
      body,
    })) as { status: number; headers: [string, string][]; body: string }
    const bytes = Uint8Array.from(atob(answer.body), (letter) => letter.charCodeAt(0))
    return new Response(bytes.length > 0 ? bytes : null, answer)
  }
