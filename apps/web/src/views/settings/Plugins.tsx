import { useData, useRun } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import { faultOf, faults } from '@flugpost/app/plugins'
import { toast } from '@flugpost/app/toast'
import type { Manifest, Output, Plugin } from '@flugpost/core'
import { SlidersHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { leadTo } from '../../app/router.ts'
import { readOurs, waiting, wholeOf } from '../../plugins/ours.ts'
import {
  Button,
  Choice,
  Dialog,
  Field,
  IconButton,
  Switch,
  TextArea,
  useConfirm,
  useDraft,
  WebLink,
} from '../../ui/index.tsx'
import { cameFrom, hostsOf, type Install, OfferButton, type Origin, useLook } from './looking.tsx'
import { Section } from './parts.tsx'

type Card = Partial<Omit<Plugin, 'source'>> &
  Pick<Manifest, 'id' | 'name' | 'description' | 'version' | 'main'> & {
    group: string
    /** Where it came from on another device, unless it comes with the app. */
    source?: string | null
    isTheme?: boolean
  }

/** Kept for the next visit, so that the page does not grow again under the hand. */
let kept: Card[] | undefined

/** Nothing while it loads, and none if that fails. Then it is tried again when the plugins here are loaded again. */
function useGallery(loadedAt: number) {
  const [cards, setCards] = useState(kept)
  const triedAt = cards?.length === 0 && loadedAt
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time is another try
  useEffect(() => {
    if (kept) return
    let isOpen = true
    void readOurs('index.json')
      .then((text) =>
        Object.entries(JSON.parse(text) as Record<string, string[]>).flatMap(([group, ids]) =>
          ids.map(async (id) => ({ ...JSON.parse(await readOurs(`${id}.json`)), group }) as Card),
        ),
      )
      .then((loading) => Promise.all(loading))
      .then((loaded) => {
        kept = loaded
        if (isOpen) setCards(loaded)
      })
      .catch(() => isOpen && setCards([]))
    return () => {
      isOpen = false
    }
  }, [triedAt])
  return cards
}

const elsewhere = 'On your other devices'

/** What can be added here. What another device has comes first, also when it does not come with the app. */
function cardsOf(
  gallery: Card[],
  offers: Output<'plugins.offers'>,
  isNew: (card: Card) => boolean,
): Card[] {
  const ours = new Set(offers.filter(({ source }) => source === 'flugpost').map(({ id }) => id))
  const others = offers.filter(({ id }) => !ours.has(id))
  return [
    ...gallery.filter(({ id }) => ours.has(id)).map((card) => ({ ...card, group: elsewhere })),
    ...others.map(({ base, source, ...offer }) => ({
      ...{ ...offer, source, isTheme: Boolean(base) },
      ...{ description: cameFrom(source), group: elsewhere },
    })),
    ...gallery.filter(({ id }) => !ours.has(id)),
  ].filter(isNew)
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

export function Plugins() {
  const run = useRun()
  const { data: plugins, dataUpdatedAt } = useData('plugins.list')
  const { data: offers = [] } = useData('plugins.offers')
  const gallery = useGallery(dataUpdatedAt)
  const waits = waiting.use()
  const [open, setOpen] = useState<string>()
  const [busy, setBusy] = useState('')
  const [dialog, confirm] = useConfirm()
  const isNew = ({ id }: Pick<Card, 'id'>) => !plugins?.some((plugin) => plugin.id === id)
  const set = plugins?.find(({ id }) => id === open)

  const install: Install = async (origin, plugin) => {
    if (!(await run('plugins.install', origin))) return false
    // Without its address or key it could not do anything yet.
    if (!origin.isOurs && isNew(plugin) && plugin.settings?.some(isNeeded)) {
      setOpen(plugin.id)
      return true
    }
    const isOff = plugins?.some(({ id, enabled }) => id === plugin.id && !enabled)
    toast(t('{name} installed', { name: plugin.name }), {
      action:
        plugin.hooks?.page && !isOff
          ? { label: t('Open'), run: () => leadTo({ view: 'plugin', id: plugin.id }) }
          : undefined,
    })
    return true
  }
  const { dialog: preview, look, lookAtFiles } = useLook(install)

  const add = async ({ group: _, source, ...card }: Card) => {
    setBusy(card.id)
    try {
      if (source === null) await lookAtFiles()
      else if (source) await look({ url: source })
      else {
        const origin = { source: await wholeOf(card), isOurs: true }
        // A new version waits here only when it wants to do more than the one that is installed.
        await (isNew(card) ? install(origin, card as Manifest) : look(origin))
      }
    } catch {
      toast(t('The plugin could not be loaded.'), { tone: 'error' })
    }
    setBusy('')
  }

  const remove = async ({ id, name }: Plugin) => {
    if (await confirm({ title: t('Remove {name}?', { name }), action: t('Remove') }))
      await run('plugins.remove', { id })
  }
  const cards = cardsOf(gallery ?? [], offers, isNew)

  return (
    <>
      {plugins && plugins.length > 0 && (
        <Section title={t('Installed')}>
          {plugins.map((plugin) => (
            <InstalledPlugin
              key={plugin.id}
              plugin={plugin}
              newer={gallery?.find(
                ({ id }) => id === plugin.id && plugin.isOld && waits.includes(id),
              )}
              busy={busy === plugin.id}
              onUpdate={add}
              onOpen={() => setOpen(plugin.id)}
              onRemove={() => void remove(plugin)}
            />
          ))}
        </Section>
      )}
      {plugins && gallery && cards.length > 0 && <Gallery cards={cards} busy={busy} onAdd={add} />}
      {plugins && gallery && <FromElsewhere look={look} lookAtFiles={lookAtFiles} />}
      <Dialog title={set?.name ?? ''} open={Boolean(set)} onClose={() => setOpen(undefined)}>
        {set?.settings.map((setting) => (
          <PluginSetting
            key={setting.id}
            setting={setting}
            value={set.values[setting.id] ?? setting.default}
            save={(value) =>
              run('plugins.configure', { id: set.id, values: { [setting.id]: value } })
            }
          />
        ))}
        <Button look="solid" className="justify-self-start" onClick={() => setOpen(undefined)}>
          {t('Done')}
        </Button>
      </Dialog>
      {preview}
      {dialog}
    </>
  )
}

function InstalledPlugin({
  plugin,
  newer,
  busy,
  onUpdate,
  onOpen,
  onRemove,
}: {
  plugin: Plugin
  /** The version that this app brings along. */
  newer?: Card
  busy: boolean
  onUpdate: (card: Card) => Promise<void>
  onOpen: () => void
  onRemove: () => void
}) {
  const run = useRun()
  const { id, name } = plugin
  const fault = faultOf(plugin, faults.use())
  return (
    <div className="feed-row flex-wrap gap-y-1.5">
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{name}</div>
        <div className="text-muted text-sm">{placeOf(plugin)}</div>
      </div>
      {plugin.settings.length > 0 && (
        <IconButton label={t('Settings of {name}', { name })} onClick={onOpen}>
          <SlidersHorizontal className="size-[1.1rem]" />
        </IconButton>
      )}
      <IconButton label={t('Remove {name}', { name })} onClick={onRemove}>
        <Trash2 className="size-[1.1rem]" />
      </IconButton>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        aria-label={name}
        aria-describedby={fault && `fault-${id}`}
        checked={plugin.enabled}
        onChange={(event) => void run('plugins.enable', { id, enabled: event.target.checked })}
      />
      {fault && (
        <p id={`fault-${id}`} className="wrap-anywhere basis-full text-alert text-sm">
          {t('Did not work ({time}): {problem}', {
            time: shortTime(fault.at),
            problem: fault.problem,
          })}
        </p>
      )}
      {newer && (
        <div className="flex basis-full items-center gap-3 text-sm">
          <p className="min-w-0 flex-1">{t('A new version wants to do more than this one.')}</p>
          <Button
            small
            busy={busy}
            aria-label={t('Update {name}', { name })}
            onClick={() => void onUpdate(newer)}
          >
            {t('Update')}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Plugins that are not installed yet. */
function Gallery({
  cards,
  busy,
  onAdd,
}: {
  cards: Card[]
  busy: string
  onAdd: (card: Card) => Promise<void>
}) {
  return (
    <Section
      title={t('Add plugins')}
      about={t(
        'Small extras for Flugpost. Each one reads your articles only if it says so, and reaches only the websites it names.',
      )}
    >
      {[...new Set(cards.map(({ group }) => group))].map((group) => (
        <div key={group}>
          <h3 className="mt-4 text-muted text-sm">{t(group)}</h3>
          <div className="plugin-cards">
            {cards
              .filter((card) => card.group === group)
              .map((card) => (
                <article key={card.id} className="plugin-card">
                  <h4 className="font-semibold">{card.name}</h4>
                  <p className="wrap-anywhere flex-1 text-[0.9375rem] leading-normal">
                    {card.description}
                  </p>
                  <p className="text-muted text-sm">
                    {card.isTheme === undefined ? placeOf(card) : card.isTheme && t('A theme')}
                    {readsAll(card) && (
                      <>
                        <br />
                        {t('Reads all your articles')}
                      </>
                    )}
                    {hostsOf(card).length > 0 && (
                      <>
                        <br />
                        {t('Asks {hosts}', { hosts: hostsOf(card).join(', ') })}
                      </>
                    )}
                  </p>
                  <OfferButton {...card} busy={busy === card.id} onAdd={() => void onAdd(card)} />
                </article>
              ))}
          </div>
        </div>
      ))}
    </Section>
  )
}

/** A plugin that someone else wrote. The person sees what it may do before it is installed. */
function FromElsewhere({
  look,
  lookAtFiles,
}: {
  look: (origin: Origin, done: () => void) => Promise<void>
  lookAtFiles: () => Promise<void>
}) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)

  return (
    <Section
      title={t('From somewhere else')}
      about={t(
        'You see what a plugin may do before it is installed. If its code is in a second file, choose both together.',
      )}
    >
      <form
        className="flex flex-wrap items-end gap-2 py-3"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          await look({ url }, () => setUrl(''))
          setBusy(false)
        }}
      >
        <Field
          className="min-w-[min(14rem,100%)] flex-1"
          label={t('Address of a plugin')}
          placeholder="https://example.com/plugin.json"
          spellCheck={false}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Button type="submit" busy={busy} disabled={!url.trim()}>
          {t('Continue')}
        </Button>
        <Button onClick={() => void lookAtFiles()}>{t('From files')}</Button>
      </form>
      <WebLink href="https://github.com/Pyrax/Flugpost/blob/main/docs/plugins.md">
        {t('How to write a plugin')}
      </WebLink>
    </Section>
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
  save: (value: Value) => unknown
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
