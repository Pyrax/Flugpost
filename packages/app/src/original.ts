import { store } from './store.ts'

export { inVersion } from '@flugpost/core/content/version'

/** The rewritten articles whose original someone liked better, on this device. */
const originals = store<string[]>([], 'originals')
export const preferOriginal = (id: string, isPreferred: boolean) =>
  originals.set((ids) => [
    ...ids.filter((entry) => entry !== id).slice(-300),
    ...(isPreferred ? [id] : []),
  ])
export const useIsOriginal = (id: string) => originals.use().includes(id)
export const isOriginal = (id: string) => originals.get().includes(id)

/** The article whose versions someone compares right now. The one by AI is large there, below its title. */
export const comparing = store<string | undefined>(undefined)
/** Whether the original is what someone reads right now. */
export const readsOriginal = (id: string) => isOriginal(id) && comparing.get() !== id
