import type { Plugin } from '@flugpost/core'
import { store } from './store.ts'

/** What went wrong with a plugin the last time. */
interface Fault {
  /** When this version was installed. Another one begins without the faults of the old one. */
  of: number
  at: number
  problem: string
  /** Where it ran. A plugin that works in one place may still fail in another. */
  place: string
  /** How often it has failed since it last worked there. A website that cannot be reached is not its fault. */
  times: number
}

/** Code runs in the windows of this device, so what went wrong is kept here and not with the plugin. */
export const faults = store<Record<string, Fault>>({}, 'plugin-faults')

type Installed = Pick<Plugin, 'id' | 'installedAt'>

export function faultOf({ id, installedAt }: Installed, all = faults.get()): Fault | undefined {
  const fault = all[id]
  return fault?.of === installedAt ? fault : undefined
}

/** After so many times, it is no accident any more. */
const often = 3

/**
 * Notes how a plugin did. Says whether it is time to tell the person that it keeps failing. `isCutOff` says that some
 * website gave no answer.
 */
export function noteRun(
  plugin: Installed,
  place: string,
  problem?: string,
  isCutOff = false,
): boolean {
  const { id, installedAt: of } = plugin
  const old = faultOf(plugin)
  if (problem === undefined) {
    if (old?.place === place) faults.set(({ [id]: _, ...others }) => others)
    return false
  }
  const times = (old?.times ?? 0) + Number(!isCutOff)
  const fault = { of, at: Date.now(), problem: problem.slice(0, 200), place, times }
  faults.set((all) => ({ ...all, [id]: fault }))
  return times >= often && isFirst(`${id} ${of}`)
}

const said = store<string[]>([], 'plugins-said')

/** What a person hears about a plugin, they hear once. */
export function isFirst(message: string): boolean {
  if (said.get().includes(message)) return false
  said.set((all) => [...all.slice(-99), message])
  return true
}
