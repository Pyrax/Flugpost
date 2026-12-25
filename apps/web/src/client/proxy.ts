import { invoke } from '@tauri-apps/api/core'
import { fetch } from '@tauri-apps/plugin-http'
import { isAndroid } from './phone-native.ts'

const isLinux = navigator.userAgent.includes('Linux') && !isAndroid

/** An AI may think for minutes, but a connection to it is there soon or never. In a bad network, none ever is. */
const connectTimeout = 20_000

/** The plugin for the network does not know the proxy from the settings of a Linux desktop, see network.rs. */
export async function fetchOut(address: string | URL | Request, init?: RequestInit) {
  const proxy = isLinux && (await invoke<string | null>('find_proxy', { url: String(address) }))
  return fetch(address, { ...init, connectTimeout, ...(proxy && { proxy: { all: proxy } }) })
}
