import { useClient, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import type { Manifest, Output } from '@flugpost/core'
import { useState } from 'react'
import { Button, Dialog, pickFiles } from '../../ui/index.tsx'

export type Origin = { url?: string; source?: string; isOurs?: boolean }
export type Install = (
  origin: Origin,
  plugin: Pick<Manifest, 'id' | 'name' | 'hooks' | 'settings'>,
) => Promise<boolean>

/** The hosts a plugin asks. An address that the person has yet to enter goes by the name of its field. */
export const hostsOf = ({
  hosts = [],
  settings = [],
}: Partial<Pick<Manifest, 'hosts' | 'settings'>>) => [
  ...hosts,
  ...settings.filter(({ kind }) => kind === 'address').map(({ label }) => label),
]

/** Where a plugin of another device came from. */
export const cameFrom = (source: string | null) =>
  source
    ? t('From {address}', { address: source.replace(/^https?:\/\//, '') })
    : t('It came from a file. Choose that file again to add it here.')

/** Puts the code of a plugin into its description, when someone chose both files. */
function sourceOf(files: { name: string; text: string }[]): string | undefined {
  const code = files.find(({ name }) => name.endsWith('.js'))?.text
  const about = files.find(({ name }) => !name.endsWith('.js'))?.text
  if (!code || !about) return about ?? code
  try {
    return JSON.stringify({ ...JSON.parse(about), code })
  } catch {
    return about
  }
}

/** The person sees what a plugin may do before it is installed. `install` says whether that has worked. */
export function useLook(install: Install) {
  const run = useRun()
  const client = useClient()
  const [preview, setPreview] = useState<{
    origin: Origin
    plugin: Output<'plugins.preview'>
    done?: () => void
  }>()
  const { plugin } = preview ?? {}
  const close = () => setPreview(undefined)

  const look = async (origin: Origin, done?: () => void) => {
    const plugin = await run('plugins.preview', origin)
    if (plugin) setPreview({ origin, plugin, done })
  }
  const lookAtFiles = async () => {
    const source = sourceOf(await pickFiles('.json,.js,application/json,text/javascript'))
    if (source) await look({ source })
  }
  /** What an update wants for the first time has a mark. */
  const marked = (line: string) =>
    plugin?.more?.includes(line) ? t('{line} (new)', { line: t(line) }) : t(line)

  const dialog = (
    <Dialog title={plugin?.name ?? ''} open={Boolean(plugin)} onClose={close}>
      {plugin && (
        <>
          <p className="text-muted">
            {plugin.description} {plugin.author && t('By {name}.', { name: plugin.author })}{' '}
            {plugin.version}
          </p>
          {plugin.can.length > 0 ? (
            <div>
              <p className="font-semibold">{t('This plugin can:')}</p>
              <ul className="mt-1.5 list-disc ps-5 leading-relaxed">
                {plugin.can.map((line) => (
                  <li key={line}>{marked(line)}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p>{t('It cannot read or change anything.')}</p>
          )}
          {(plugin.reachesAnywhere || hostsOf(plugin).length > 0) && (
            <p className="rounded-ui bg-alert-fill p-3 text-on-alert-fill">
              {plugin.reachesAnywhere
                ? t('It can open any website, and so pass on what it reads.')
                : t('It can send data to: {hosts}', {
                    hosts: hostsOf(plugin).map(marked).join(', '),
                  })}
            </p>
          )}
          {plugin.replaces && (
            <p>
              {t('It takes the place of {name} and starts without its settings.', {
                name: plugin.replaces,
              })}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={close}>{t('Cancel')}</Button>
            <Button
              look="solid"
              onClick={async () => {
                const origin = { ...preview?.origin, source: plugin.source }
                if (!(await install(origin, plugin))) return
                if (plugin.theme) await client.call('settings.update', { theme: plugin.id })
                preview?.done?.()
                close()
              }}
            >
              {plugin.more ? t('Update') : t('Install')}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  )
  return { dialog, look, lookAtFiles }
}

/** Adds what another device has. Without an address, only the file of it can bring it here. */
export function OfferButton({
  name,
  source,
  busy,
  onAdd,
}: {
  name: string
  source?: string | null
  busy?: boolean
  onAdd: () => void
}) {
  const [label, whole] =
    source === null
      ? [t('Choose the file'), t('Choose the file of {name}', { name })]
      : [t('Add'), t('Add {name}', { name })]
  return (
    <Button small className="justify-self-start" busy={busy} aria-label={whole} onClick={onAdd}>
      {label}
    </Button>
  )
}
