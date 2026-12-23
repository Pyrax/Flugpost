import { useOpml } from '@flugpost/app/feeds'
import { ask, bridge } from './native.ts'

/** Android shows its own window to choose a file or a folder. Nothing comes back when someone closes it. */
export const pickText = async () =>
  (await ask<string | null>((native, done) => native.pickText(done))) ?? undefined
export const pickFolder = async () =>
  (await ask<string | null>((native, done) => native.pickFolder(done))) ?? undefined
export const saveText = (name: string, text: string) => bridge().saveText(name, text)

export const useOpmlFiles = () => useOpml(pickText, saveText)

/** "content://…/tree/primary%3ADocuments%2FVault" is the folder Documents/Vault. */
export const folderName = (address: string) =>
  decodeURIComponent(address.split('/').at(-1) ?? '')
    .split(':')
    .at(-1) || address
