import type { Limits } from '@flugpost/core'

type Invoke = (command: string, args: { request: object }) => Promise<unknown>

/** Loads a page with one question to the native side, see apps/desktop/src-tauri/src/network.rs. */
export async function loadPage(
  invoke: Invoke,
  url: string,
  { method = 'GET', headers, body, maxBytes, onlyStart, timeout }: RequestInit & Limits,
): Promise<Response> {
  const all = new Headers(headers)
  if (body && !all.has('Content-Type')) all.set('Content-Type', 'text/plain;charset=UTF-8')
  const request = { url, method, headers: [...all], body, maxBytes, onlyStart, timeout }
  const page = new Uint8Array((await invoke('load_page', { request })) as ArrayBuffer)
  const size = new DataView(page.buffer).getUint32(0, true) + 4
  const head: { status: number; headers: [string, string][] } = JSON.parse(
    new TextDecoder().decode(page.subarray(4, size)),
  )
  return new Response(size < page.length ? page.subarray(size) : null, {
    // Some websites answer with 999, and a Response only knows what the standard allows.
    status: head.status > 599 ? 502 : head.status,
    // The same goes for headers. In an address, these letters are written like this anyway.
    headers: head.headers.map(([name, value]) => [
      name,
      value.replace(/[\u0100-\u{10ffff}]/gu, encodeURIComponent),
    ]),
  })
}

/** Works like `fetch` where there is no window, and so no plugin for the network. The answer comes in one piece. */
export const fetchOver =
  (invoke: Invoke) =>
  (address: string | URL | Request, init?: RequestInit): Promise<Response> =>
    loadPage(invoke, String(address), {
      ...init,
      // An AI may think for some minutes, see ai/ask.ts in packages/core.
      ...{ maxBytes: 12_000_000, onlyStart: false, timeout: 300_000 },
    })
