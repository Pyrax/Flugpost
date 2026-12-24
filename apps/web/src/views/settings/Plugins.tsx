import { useClient, useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Manifest, Plugin } from '@flugpost/core'
import { SlidersHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { navigate } from '../../app/router.ts'
import {
  Button,
  Choice,
  Dialog,
  Field,
  IconButton,
  pickFiles,
  Switch,
  TextArea,
  useConfirm,
  useDraft,
} from '../../ui/index.tsx'
import { Section } from './parts.tsx'

/** The folder with the plugins that come with the app. They are also the examples for writing one. */
const folder = './plugins/'
type Card = Partial<Plugin> &
  Pick<Manifest, 'id' | 'name' | 'description' | 'version' | 'main'> & { group: string }

const read = async (file: string) => {
  const response = await fetch(folder + file)
  if (!response.ok) throw new Error(file)
  return response.text()
}

function useGallery() {
  const [cards, setCards] = useState<Card[]>([])
  useEffect(() => {
    let isOpen = true
    void read('index.json')
      .then((text) =>
        Object.entries(JSON.parse(text) as Record<string, string[]>).flatMap(([group, ids]) =>
          ids.map(async (id) => ({ ...JSON.parse(await read(`${id}.json`)), group }) as Card),
        ),
      )
      .then((loading) => Promise.all(loading))
      .then((loaded) => isOpen && setCards(loaded))
      .catch(() => {})
    return () => {
      isOpen = false
    }
  }, [])
  return cards
}

/** Where a plugin shows up, so that nobody has to look for it. */
const placeOf = ({ hooks }: Pick<Card, 'hooks'>) =>
  [
    hooks?.page && t('A page of its own'),
    hooks?.articlePanel && t('Below articles'),
    hooks?.articleActions?.length && t('In the menu of an article'),
  ]
    .filter((place) => typeof place === 'string')
    .map((place, index) => (index === 0 ? place : place[0]?.toLowerCase() + place.slice(1)))
    .join(', ') || (hooks?.newArticles ? t('In the background') : t('A theme'))

/** Others see only the article that is open, or none at all. */
const readsAll = ({ commands = [] }: Pick<Card, 'commands'>) => commands.includes('articles.list')

const isNeeded = ({ kind, default: value }: Plugin['settings'][number]) =>
  (kind === 'address' || kind === 'password') && !value

/** The hosts a plugin asks. An address that the person has yet to enter goes by the name of its field. */
const hostsOf = ({ hosts = [], settings = [] }: Pick<Card, 'hosts' | 'settings'>) =>
  [...hosts, ...settings.filter(({ kind }) => kind === 'address').map(({ label }) => label)].join(
    ', ',
  )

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

type Origin = { url?: string; source?: string; isOurs?: boolean }

export function Plugins() {
  const run = useRun()
  const client = useClient()
  const gallery = useGallery()
  const { data } = useData('plugins.list')
  const plugins = data as Plugin[] | undefined
  const [url, setUrl] = useState('')
  const [preview, setPreview] = useState<{
    origin: Origin
    plugin: Omit<Manifest, 'code' | 'main'> & {
      can: string[]
      size: number
      reachesAnywhere: boolean
      replaces?: string
    }
  }>()
  const [open, setOpen] = useState<string>()
  const [busy, setBusy] = useState('')
  const [dialog, confirm] = useConfirm()

  const look = async (origin: Origin) => {
    setBusy('preview')
    const plugin = await run('plugins.preview', origin)
    setBusy('')
    if (plugin) setPreview({ origin: { url: origin.url, source: plugin.source }, plugin })
  }

  const install = async (
    origin: Origin,
    plugin: Pick<Card, 'id' | 'name' | 'hooks' | 'settings'>,
  ) => {
    if (!(await run('plugins.install', origin))) return false
    // Without its address or key it could not do anything yet.
    if (!origin.isOurs && isNew(plugin) && plugin.settings?.some(isNeeded)) {
      setOpen(plugin.id)
      return true
    }
    toast(t('{name} is ready', { name: plugin.name }), {
      action: plugin.hooks?.page && {
        label: t('Open'),
        run: () => navigate({ view: 'plugin', id: plugin.id }),
      },
    })
    return true
  }

  const add = async ({ main, group: _, ...card }: Card) => {
    setBusy(card.id)
    try {
      const code = main && (await read(main))
      await install({ source: JSON.stringify({ ...card, code }), isOurs: true }, card)
    } catch {
      toast(t('The plugin could not be loaded.'), { tone: 'error' })
    }
    setBusy('')
  }

  const isNew = ({ id }: Pick<Card, 'id'>) => !plugins?.some((plugin) => plugin.id === id)
  const set = plugins?.find(({ id }) => id === open)

  return (
    <>
      {plugins && plugins.length > 0 && (
        <Section title={t('Installed')}>
          {plugins.map((plugin) => {
            const newer = gallery.find(
              ({ id, version }) =>
                id === plugin.id && plugin.source === 'flugpost' && version !== plugin.version,
            )
            return (
              <div key={plugin.id} className="feed-row">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{plugin.name}</div>
                  <div className="text-muted text-sm">{placeOf(plugin)}</div>
                </div>
                {newer && (
                  <Button small busy={busy === plugin.id} onClick={() => void add(newer)}>
                    {t('Update')}
                  </Button>
                )}
                {plugin.settings.length > 0 && (
                  <IconButton
                    label={t('Settings of {name}', { name: plugin.name })}
                    onClick={() => setOpen(plugin.id)}
                  >
                    <SlidersHorizontal className="size-[1.1rem]" />
                  </IconButton>
                )}
                <IconButton
                  label={t('Remove {name}', { name: plugin.name })}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: t('Remove {name}?', { name: plugin.name }),
                        action: t('Remove'),
                      })
                    )
                      await run('plugins.remove', { id: plugin.id })
                  }}
                >
                  <Trash2 className="size-[1.1rem]" />
                </IconButton>
                <input
                  type="checkbox"
                  role="switch"
                  className="switch"
                  aria-label={plugin.name}
                  checked={plugin.enabled}
                  onChange={(event) =>
                    void run('plugins.enable', { id: plugin.id, enabled: event.target.checked })
                  }
                />
              </div>
            )
          })}
        </Section>
      )}
      {plugins && gallery.some(isNew) && (
        <Section
          title={t('Add plugins')}
          about={t(
            'Each one runs in a closed frame. It reads your articles only if it says so, and reaches only the sites it names.',
          )}
        >
          {[...new Set(gallery.filter(isNew).map(({ group }) => group))].map((group) => (
            <div key={group}>
              <h3 className="mt-4 text-muted text-sm">{t(group)}</h3>
              <div className="plugin-cards">
                {gallery
                  .filter((card) => card.group === group && isNew(card))
                  .map((card) => (
                    <article key={card.id} className="plugin-card">
                      <h4 className="font-semibold">{card.name}</h4>
                      <p className="flex-1 text-[0.9375rem] leading-normal">{card.description}</p>
                      <p className="text-muted text-sm">
                        {placeOf(card)}
                        {readsAll(card) && (
                          <>
                            <br />
                            {t('Reads all your articles')}
                          </>
                        )}
                        {hostsOf(card) ? (
                          <>
                            <br />
                            {t('Asks {hosts}', { hosts: hostsOf(card) })}
                          </>
                        ) : null}
                      </p>
                      <Button
                        small
                        className="justify-self-start"
                        busy={busy === card.id}
                        aria-label={t('Add {name}', { name: card.name })}
                        onClick={() => void add(card)}
                      >
                        {t('Add')}
                      </Button>
                    </article>
                  ))}
              </div>
            </div>
          ))}
        </Section>
      )}
      <Section
        title={t('From somewhere else')}
        about={t(
          'You see what a plugin may do before it is installed. If its code is in a second file, choose both together.',
        )}
      >
        <form
          className="flex flex-wrap items-end gap-2 py-3"
          onSubmit={(event) => {
            event.preventDefault()
            void look({ url })
          }}
        >
          <Field
            className="min-w-56 flex-1"
            label={t('Address of a plugin')}
            placeholder="https://example.com/plugin.json"
            spellCheck={false}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <Button type="submit" busy={busy === 'preview'} disabled={!url.trim()}>
            {t('Continue')}
          </Button>
          <Button
            onClick={async () => {
              const source = sourceOf(await pickFiles('.json,.js,application/json,text/javascript'))
              if (source) await look({ source })
            }}
          >
            {t('From files')}
          </Button>
        </form>
        <a
          className="link"
          href="https://github.com/Pyrax/Flugpost/blob/main/docs/plugins.md"
          target="_blank"
          rel="noreferrer"
        >
          {t('How to write a plugin')}
        </a>
      </Section>
      <Dialog
        title={preview?.plugin.name ?? ''}
        open={Boolean(preview)}
        onClose={() => setPreview(undefined)}
      >
        {preview && (
          <>
            <p className="text-muted">
              {preview.plugin.description}{' '}
              {preview.plugin.author && t('By {name}.', { name: preview.plugin.author })}{' '}
              {preview.plugin.version}
            </p>
            {preview.plugin.can.length > 0 ? (
              <div>
                <p className="font-semibold">{t('This plugin can:')}</p>
                <ul className="mt-1.5 list-disc ps-5 leading-relaxed">
                  {preview.plugin.can.map((line) => (
                    <li key={line}>{t(line)}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p>{t('It cannot read or change anything.')}</p>
            )}
            {(preview.plugin.reachesAnywhere || hostsOf(preview.plugin)) && (
              <p className="rounded-ui bg-alert-fill p-3 text-on-alert-fill">
                {preview.plugin.reachesAnywhere
                  ? t('It can open any website, and so pass on what it reads.')
                  : t('It can send data to: {hosts}', { hosts: hostsOf(preview.plugin) })}
              </p>
            )}
            {preview.plugin.replaces && (
              <p>
                {t('It takes the place of {name} and starts without its settings.', {
                  name: preview.plugin.replaces,
                })}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button onClick={() => setPreview(undefined)}>{t('Cancel')}</Button>
              <Button
                look="solid"
                onClick={async () => {
                  if (!(await install(preview.origin, preview.plugin))) return
                  if (preview.plugin.theme)
                    await client.call('settings.update', { theme: preview.plugin.id })
                  setPreview(undefined)
                  setUrl('')
                }}
              >
                {t('Install')}
              </Button>
            </div>
          </>
        )}
      </Dialog>
      <Dialog title={set?.name ?? ''} open={Boolean(set)} onClose={() => setOpen(undefined)}>
        {set?.settings.map((setting) => (
          <PluginSetting
            key={setting.id}
            setting={setting}
            value={set.values[setting.id] ?? setting.default}
            save={(value) =>
              void run('plugins.configure', { id: set.id, values: { [setting.id]: value } })
            }
          />
        ))}
        <Button look="solid" className="justify-self-start" onClick={() => setOpen(undefined)}>
          {t('Done')}
        </Button>
      </Dialog>
      {dialog}
    </>
  )
}

type Value = string | number | boolean

function PluginSetting({
  setting: { label, hint, kind, options },
  value,
  save,
}: {
  setting: Plugin['settings'][number]
  value: Value
  save: (value: Value) => void
}) {
  const draft = useDraft(String(value), (text) => save(kind === 'number' ? Number(text) : text))
  if (kind === 'lines')
    return <TextArea label={label} hint={hint} rows={6} spellCheck={false} {...draft} />
  if (kind === 'switch')
    return <Switch label={label} hint={hint} checked={value === true} onChange={save} />
  if (kind === 'choice')
    return (
      <Choice label={label} hint={hint} value={String(value)} options={options} onChange={save} />
    )
  return (
    <Field
      label={label}
      hint={hint}
      type={kind === 'address' ? 'text' : kind}
      inputMode={kind === 'address' ? 'url' : undefined}
      autoComplete="off"
      spellCheck={false}
      {...draft}
    />
  )
}
