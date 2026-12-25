import { invoke } from '@tauri-apps/api/core'
import { fetch } from '@tauri-apps/plugin-http'
import { isAndroid } from './phone-native.ts'

const isLinux = navigator.userAgent.includes('Linux') && !isAndroid

/** The plugin for the network does not know the proxy from the settings of a Linux desktop, see network.rs. */
export async function fetchOut(address: string | URL | Request, init?: RequestInit) {
  const proxy = isLinux && (await invoke<string | null>('find_proxy', { url: String(address) }))
  return fetch(address, proxy ? { ...init, proxy: { all: proxy } } : init)
}
