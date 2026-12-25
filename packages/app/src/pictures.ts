import type { Settings } from '@flugpost/core'
import { useSyncExternalStore } from 'react'
import { queries, useData } from './data.ts'

/** What browsers on Android tell about the network. Others leave out its type, or know nothing at all. */
interface Connection {
  type?: string
}
let connection = (navigator as { connection?: Connection & EventTarget }).connection
/** An app may know more than its page, see client/phone.ts of the web app. */
export const setConnection = (next: Connection & EventTarget) => {
  connection = next
}

export const tellsNetwork = ({ type = 'unknown' }: Connection = connection ?? {}) =>
  type !== 'unknown'

/** Where nobody knows the network, waiting for Wi-Fi would never end. */
const isOnWifi = (now: Connection) =>
  !tellsNetwork(now) || now.type === 'wifi' || now.type === 'ethernet'

/** Whether loading something costs no mobile data, as far as this device tells. */
export const isFree = () => isOnWifi(connection ?? {})

/** When pictures inside articles load by themselves: now, once there is Wi-Fi, or never. */
export function whenPictures(pictures: Settings['pictures'], now: Connection = {}) {
  if (pictures === 'wifi') return isOnWifi(now) ? 'now' : 'later'
  return pictures === 'always' ? 'now' : 'never'
}

/** Calls when this device goes from one network to another, if it tells, and often also when the same one gets faster. */
const onNetwork = (listener: () => void) => {
  connection?.addEventListener('change', listener)
  return () => connection?.removeEventListener('change', listener)
}

/** The same for this device, also when it joins or leaves a Wi-Fi. Undefined until the settings are there. */
export function usePictures() {
  const pictures = useData('settings.get').data?.pictures
  return useSyncExternalStore(onNetwork, () => pictures && whenPictures(pictures, connection))
}

/** Whether what nobody asked for waits for Wi-Fi now. The engine decides the same for the feeds, see wifi.ts there. */
export const waitsForWifi = () =>
  !isFree() && Boolean(queries.getQueryData<Settings>(['settings.get', {}])?.wifiOnly)

export function useWaitsForWifi() {
  const wifiOnly = useData('settings.get').data?.wifiOnly
  return useSyncExternalStore(onNetwork, () => Boolean(wifiOnly) && !isFree())
}

/** Calls when this device joins a Wi-Fi, once for each time. */
export function onWifi(listener: () => void) {
  let was = isFree()
  return onNetwork(() => {
    const isNow = isFree()
    if (isNow && !was) listener()
    was = isNow
  })
}
