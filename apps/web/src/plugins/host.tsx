import { messageOf, useClient } from '@flugpost/app/data'
import { locale, t } from '@flugpost/app/language'
import { noteRun } from '@flugpost/app/plugins'
import { store } from '@flugpost/app/store'
import { textOfArticle } from '@flugpost/app/texts'
import { during, toast } from '@flugpost/app/toast'
import type { Client, CommandName, Input, Output, Plugin } from '@flugpost/core'
import { complete } from '@flugpost/core/address'
import { useEffect, useMemo, useRef, useState } from 'react'
import { asData } from '../app/photos.ts'
import { isTouch } from '../app/platform.ts'
import { navigate } from '../app/router.ts'
import { mode } from '../app/theme.ts'
import { wait } from '../app/wait.ts'
import { Button, Empty, saveFile, toClipboard } from '../ui/index.tsx'
import { showPlugins, usePlugins } from './enabled.ts'

/** What people type as an address, made complete, so that code can add a path to it. */
const addressesOf = ({ settings, values }: Plugin) =>
  Object.fromEntries(
    settings
      .filter(({ id, kind }) => kind === 'address' && values[id])
      .map(({ id }) => [id, complete(String(values[id]).trim()).replace(/\/+$/, '')]),
  )

// This code may come with a click, such as the one that opens the plugin.
let touchedAt = Date.now()
const touch = ({ isTrusted }: Event) => {
  // A key that a frame hands on was pressed inside of it.
  if (isTrusted) touchedAt = Date.now()
}
for (const kind of ['pointerdown', 'keydown'])
  addEventListener(kind, touch, { capture: true, passive: true })

/**
 * Whether the person just clicked inside of the frame. The browser only tells that they clicked somewhere, and for five
 * seconds. A click in the app itself, such as the one that opened the plugin, only counts for our own plugins.
 */
const isClicked = ({ source }: Plugin) =>
  navigator.userActivation?.isActive !== false &&
  (source === 'flugpost' || Date.now() - touchedAt > 5000)

const pluginColors = [
  ...['bg', 'panel', 'raised', 'ink', 'muted', 'line', 'accent', 'on-accent', 'ai'],
  ...['alert', 'alert-fill', 'on-alert-fill'],
]

const fonts = new Map<string, Promise<string>>()

/** The typefaces of the theme as text. The frame of a plugin cannot load files of the app itself. */
function fontsOf(style: CSSStyleDeclaration): Promise<string> {
  const names = ['--body', '--head'].map((name) => firstFont(style.getPropertyValue(name)))
  const key = names.join()
  const known = fonts.get(key)
  if (known) return known
  const faces = [...document.styleSheets].flatMap((sheet) => {
    try {
      return [...sheet.cssRules]
        .filter((rule) => rule instanceof CSSFontFaceRule)
        .filter(
          ({ style: face }) =>
            names.includes(firstFont(face.getPropertyValue('font-family'))) &&
            !/500|italic/.test(face.getPropertyValue('font-weight') + face.fontStyle) &&
            /^$|U\+0+-0*FF/i.test(face.getPropertyValue('unicode-range')),
        )
        .map((rule) => ({ rule, base: sheet.href ?? document.baseURI }))
    } catch {
      return [] // A sheet from another place, such as one of an extension.
    }
  })
  const loading = Promise.all(
    faces.map(async ({ rule, base }) => {
      const file = /url\("?([^")]+)/.exec(rule.style.getPropertyValue('src'))?.[1]
      if (!file) return ''
      const data = await fetch(new URL(file, base)).then((response) => response.blob())
      const { style: face } = rule
      return `@font-face{font-family:${face.getPropertyValue('font-family')};font-weight:${face.getPropertyValue('font-weight') || 400};src:url(${await asData(data)})}`
    }),
  ).then(
    (list) => list.join(''),
    () => '',
  )
  fonts.set(key, loading)
  return loading
}
const firstFont = (list: string) => (list.split(',')[0] ?? '').replace(/["']/g, '').trim()

/** Everything a plugin learns or changes goes through this, so that the engine can leave out what is private. */
export const callFor =
  (client: Client, { id }: Plugin) =>
  <Name extends CommandName>(name: Name, input: Input<Name>): Promise<Output<Name>> =>
    client.call('plugins.call', { id, name, input }) as Promise<Output<Name>>

/** Where a plugin runs, and what its code is called with there. */
const hookAt = {
  page: 'page',
  panel: 'articlePanel',
  action: 'articleAction',
  background: 'newArticles',
}
type Place = keyof typeof hookAt

/** Whose code has something to do right now. When it is still here at the start, that code has stopped the app. */
const busy = store<{ id: string; place: Place } | null>(null, 'plugin-busy')
let stopper = busy.get()
// A page that still does this was left by the person, and was not stopped.
for (const event of ['pagehide', 'visibilitychange']) addEventListener(event, () => busy.set(null))
// Another window goes on, so it was only at work.
addEventListener('storage', ({ key }) => {
  if (key === 'flugpost:plugin-busy') stopper = null
})

let turn: Promise<unknown> = Promise.resolve()
/**
 * On a phone, the frames share one thread with the app, and code that never ends stops all of it. So one after the other
 * gets something to do. Where a frame has a thread of its own, the others do not wait for it any longer than this.
 */
function giveTurn(plugin: Plugin, place: Place, give: () => Promise<void> | undefined): void {
  turn = turn
    .then(() => {
      busy.set({ id: plugin.id, place })
      return Promise.race([give(), wait(1000)])
    })
    .catch(() => {})
    .then(() => busy.set(null))
}

/** What has stopped the app would do it again each time, so it is switched off. */
async function isStopper(client: Client, plugin: Plugin): Promise<boolean> {
  if (stopper?.id !== plugin.id) return false
  const { id, name } = plugin
  noteRun(plugin, stopper.place, t('Flugpost stopped while it was working.'))
  await client.call('plugins.enable', { id, enabled: false })
  stopper = null
  busy.set(null)
  toast(t('{name} made Flugpost stop, so it is switched off.', { name }), { action: showPlugins() })
  return true
}

interface Message {
  type: string
  id: number
  name: string
  input: unknown
  text: string
  target: string
  key: string
  height: number
  error?: string
}

/** Copies, saves or opens something. An address can carry away what the code has read, so only a click does it. */
function reachOut(plugin: Plugin, message: Message): void {
  const ask = (question: string, label: string, run: () => void) => {
    if (isClicked(plugin)) run()
    else toast(question, { action: { label, run } })
  }
  const { name } = plugin
  if (message.type === 'copy')
    ask(t('{name} wants to copy something for you.', { name }), t('Copy'), async () => {
      if (await toClipboard(String(message.text).slice(0, 200_000))) toast(t('Copied'))
    })
  if (message.type === 'save') {
    const file = String(message.name).replace(/[\\/]/g, ' ').slice(0, 120)
    ask(t('{name} wants to save the file {file}.', { name, file }), t('Save'), () =>
      saveFile(file, String(message.text)),
    )
  }
  if (message.type === 'open') {
    const target = String(message.target)
    if (/^https?:\/\//.test(target))
      ask(
        t('{name} wants to open {address}', { name, address: target.slice(0, 160) }),
        t('Open'),
        () => open(target, '_blank', 'noopener,noreferrer'),
      )
    else navigate({ view: 'home', article: target })
  }
}

/**
 * What the frame does with the keys while it has the focus. Beside an article, a key could change something without the
 * word of the person, so only a page of a plugin may hand them on.
 */
function takeKeys(frame: HTMLIFrameElement, { type, key }: Message): void {
  const reader = frame.closest<HTMLElement>('.reader')
  if (type === 'leave' && !isTouch()) reader?.focus({ preventScroll: true })
  if (type === 'key' && !reader)
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: String(key), bubbles: true }))
}

/** Follows a run of the code, and notes what goes wrong. It has a minute, unless it waits for an answer then. */
function watchRun(plugin: Plugin, place: Place) {
  const { promise: isDone, resolve: done } = Promise.withResolvers<void>()
  let isNoted = false
  let isCutOff = false
  let asked = 0
  /** The first mistake counts, and without one the plugin has worked. */
  const note = (problem?: string) => {
    if (isNoted) return
    isNoted = Boolean(problem)
    // Whoever is waiting for the plugin sees each mistake anyway.
    if (noteRun(plugin, place, problem, isCutOff) && (place === 'panel' || place === 'background'))
      toast(t('{name} keeps failing.', { name: plugin.name }), { action: showPlugins() })
  }
  const finish = (problem?: string) => {
    clearTimeout(timer)
    done()
    if (problem) note(problem)
    // The browser tells of what nobody caught a little later.
    else setTimeout(note, 500)
    if (problem && (place === 'page' || place === 'action'))
      toast(`${plugin.name}: ${problem.slice(0, 200)}`, { tone: 'error' })
  }
  const giveUp = () => (asked === 0 ? finish(t('It did not finish within a minute.')) : done())
  // A phone may have slept until the first of them is over.
  let timer = setTimeout(() => {
    timer = setTimeout(giveUp, 5000)
  }, 55_000)
  return {
    isDone,
    note,
    finish,
    /** What it asks for, and what the answer or the problem is. */
    async ask(work: Promise<unknown>) {
      asked++
      try {
        return { result: await work }
      } catch (error) {
        isCutOff ||= (error as { status?: number }).status === 503
        return { error: messageOf(error) }
      } finally {
        asked--
      }
    },
    stop() {
      clearTimeout(timer)
      done()
    },
  }
}

/**
 * Plugins run in a frame without any rights: no cookies, no storage, no access to this page. The frame allows
 * network access only to the hosts the plugin named, and every command goes through the list the person agreed to.
 */
function connect(
  frame: HTMLIFrameElement,
  plugin: Plugin,
  client: Client,
  place: Place,
  payload: object,
  onHeight?: (height: number) => void,
) {
  const watch = watchRun(plugin, place)
  const isShown = place === 'page' || place === 'panel'
  let isStarted = false
  let rest = () => {}
  const send = (message: object) =>
    giveTurn(plugin, place, () => {
      const { promise, resolve } = Promise.withResolvers<void>()
      rest = resolve
      frame.contentWindow?.postMessage(message, '*')
      return frame.contentWindow ? promise : undefined
    })

  const start = async () => {
    if (await isStopper(client, plugin)) return watch.stop()
    const memory = await client.call('plugins.memory', { id: plugin.id }).catch(() => null)
    const style = getComputedStyle(document.documentElement)
    const colors = Object.fromEntries(
      pluginColors.map((name) => [name, style.getPropertyValue(`--${name}`)]),
    )
    send({
      type: 'start',
      code: plugin.code,
      hosts: plugin.hosts,
      place,
      settings: {
        ...Object.fromEntries(plugin.settings.map((entry) => [entry.id, entry.default])),
        ...plugin.values,
        ...addressesOf(plugin),
      },
      memory,
      locale: locale(),
      mode: mode.get(),
      colors,
      font: style.getPropertyValue('--body'),
      head: style.getPropertyValue('--head'),
      headWeight: style.getPropertyValue('--head-weight'),
      fontFaces: isShown ? await fontsOf(style) : '',
    })
  }

  const answer = async ({ type, name, input }: Message) => {
    if (type === 'call' && !plugin.commands.includes(name))
      throw new Error(`This plugin may not use ${name}.`)
    return type === 'call'
      ? callFor(client, plugin)(name as CommandName, input as never)
      : client.call(type === 'keep' ? 'plugins.keep' : 'plugins.fetch', {
          ...(input as object),
          id: plugin.id,
        } as never)
  }

  /** How the run goes. */
  const follow = async ({ type, error }: Message) => {
    const problem = error && String(error)
    if (type === 'loaded') await start()
    if (type === 'idle') rest()
    if (type === 'failed') watch.note(problem)
    if (type === 'done' || (type === 'started' && problem)) watch.finish(problem)
    // A page or panel can load itself again and still has the same task. An action is done only once.
    else if (type === 'started' && (isShown || !isStarted)) {
      isStarted = true
      send({ type: 'hook', name: hookAt[place], payload })
    }
  }

  const receive = async (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return
    const message = event.data as Message
    const { type } = message
    await follow(message)
    if (type === 'toast') toast(`${plugin.name}: ${String(message.text).slice(0, 200)}`)
    if (type === 'height') onHeight?.(Number(message.height) || 0)
    if (document.activeElement === frame) takeKeys(frame, message)
    if (type === 'call' || type === 'fetch' || type === 'keep')
      send({ type: 'result', id: message.id, ...(await watch.ask(answer(message))) })
    // The rest touches what the person is doing, so a plugin that works in the background cannot use it.
    else if (place !== 'background') reachOut(plugin, message)
  }
  addEventListener('message', receive)

  const close = () => {
    removeEventListener('message', receive)
    watch.stop()
    rest()
  }
  return { isDone: watch.isDone, close }
}

const frameFor = (plugin: Plugin) => {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts allow-forms')
  frame.title = plugin.name
  frame.src = new URL('./plugin.html', document.baseURI).href
  return frame
}

/** Runs one hook without showing anything, and then removes the frame again. */
export async function runHidden(
  client: Client,
  plugin: Plugin,
  place: 'action' | 'background',
  payload: object,
): Promise<void> {
  const frame = frameFor(plugin)
  frame.hidden = true
  const connection = connect(frame, plugin, client, place, payload)
  document.body.append(frame)
  try {
    await connection.isDone
  } finally {
    connection.close()
    frame.remove()
  }
}

/** What the code of a plugin learns about an article. */
async function describe(client: Client, plugin: Plugin, id: string) {
  const call = callFor(client, plugin)
  // This may load the whole text, which then counts for everything.
  const file = await call('markdown.get', { articleId: id })
  const article = await call('articles.get', { id })
  const { title, url, excerpt, author, publishedAt, feedTitle, lang, words, tags } = article
  return {
    ...{ id, title, url, excerpt, author, publishedAt, feedTitle, lang, words, tags },
    markdown: file.content,
    text: textOfArticle(article),
  }
}

export async function runArticleAction(client: Client, plugin: Plugin, action: string, id: string) {
  try {
    const article = await describe(client, plugin, id)
    await during(
      t('{name} is working', { name: plugin.name }),
      runHidden(client, plugin, 'action', { action, article }),
    )
  } catch (error) {
    toast(messageOf(error), { tone: 'error' })
  }
}

/** A page that belongs to a plugin. */
export function PluginPage({ id }: { id: string }) {
  const client = useClient()
  const plugin = usePlugins().find((entry) => entry.id === id)
  const box = useRef<HTMLDivElement>(null)
  const now = mode.use()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page starts again in the new colors
  useEffect(() => {
    if (!plugin || !box.current) return
    const frame = frameFor(plugin)
    frame.className = 'size-full border-0'
    const connection = connect(frame, plugin, client, 'page', {})
    box.current.replaceChildren(frame)
    return () => {
      connection.close()
      frame.remove()
    }
  }, [plugin?.id, plugin?.code, plugin?.values, client, now])
  return (
    <div className="page-fill panel">
      {plugin ? (
        <div ref={box} className="m-0.5 min-h-0 flex-1" />
      ) : (
        <Empty
          title={t('This plugin is not installed')}
          action={
            <Button onClick={() => navigate({ view: 'settings', id: 'plugins' })}>
              {t('Plugins')}
            </Button>
          }
        />
      )}
    </div>
  )
}

/** The places of plugins below the text of an article. They all share one look at it. */
export function ArticlePanels({ id }: { id: string }) {
  const client = useClient()
  const plugins = usePlugins().filter(({ hooks }) => hooks.articlePanel)
  const [first] = plugins
  // biome-ignore lint/correctness/useExhaustiveDependencies: all of them learn the same
  const about = useMemo(() => first && describe(client, first, id), [client, id, first?.id])
  return (
    about && plugins.map((plugin) => <ArticlePanel key={plugin.id} about={about} plugin={plugin} />)
  )
}

type About = ReturnType<typeof describe>

function ArticlePanel({ about, plugin }: { about: About; plugin: Plugin }) {
  const client = useClient()
  const box = useRef<HTMLDivElement>(null)
  const now = mode.use()
  const [height, setHeight] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the panel starts again in the new colors
  useEffect(() => {
    if (!box.current) return
    let connection: ReturnType<typeof connect> | undefined
    let isOver = false
    const frame = frameFor(plugin)
    frame.className = 'size-full border-0'
    void about
      .then((article) => {
        if (isOver || !box.current) return
        connection = connect(frame, plugin, client, 'panel', { article }, setHeight)
        box.current.replaceChildren(frame)
      })
      .catch(() => {})
    return () => {
      isOver = true
      connection?.close()
      frame.remove()
    }
  }, [about, plugin.id, plugin.code, plugin.values, client, now])
  return (
    <div
      ref={box}
      className={height > 0 ? 'mt-8 overflow-hidden rounded-ui border border-line p-4' : 'h-0'}
      style={height > 0 ? { height: height + 34 } : undefined}
    />
  )
}
