import { messageOf, useClient, useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { during, toast } from '@flugpost/app/toast'
import {
  type Client,
  type CommandName,
  type Input,
  type Output,
  type Plugin,
  parseContent,
  toText,
} from '@flugpost/core'
import { complete } from '@flugpost/core/address'
import { useEffect, useMemo, useRef, useState } from 'react'
import { asData } from '../app/photos.ts'
import { navigate } from '../app/router.ts'
import { mode } from '../app/theme.ts'
import { wait } from '../app/wait.ts'
import { Button, Empty, saveFile, toClipboard } from '../ui/index.tsx'

/** What people type as an address, made complete, so that code can add a path to it. */
const addressesOf = ({ settings, values }: Plugin) =>
  Object.fromEntries(
    settings
      .filter(({ id, kind }) => kind === 'address' && values[id])
      .map(({ id }) => [id, complete(String(values[id]).trim()).replace(/\/+$/, '')]),
  )

let touchedAt = 0
for (const kind of ['pointerdown', 'keydown'])
  addEventListener(kind, () => (touchedAt = Date.now()), { capture: true, passive: true })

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
const callFor =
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

interface Message {
  type: string
  id: number
  name: string
  input: unknown
  text: string
  target: string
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
 * Plugins run in a frame without any rights: no cookies, no storage, no access to this page. The frame allows
 * network access only to the hosts the plugin named, and every command goes through the list the person agreed to.
 */
function connect(
  frame: HTMLIFrameElement,
  plugin: Plugin,
  client: Client,
  place: keyof typeof hookAt,
  payload: object,
  onHeight?: (height: number) => void,
) {
  let done: () => void
  const isDone = new Promise<void>((resolve) => {
    done = resolve
  })
  const isShown = place === 'page' || place === 'panel'
  let isStarted = false
  const send = (message: object) => frame.contentWindow?.postMessage(message, '*')

  const start = async () => {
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
      mode: mode.get(),
      colors,
      font: style.getPropertyValue('--body'),
      head: style.getPropertyValue('--head'),
      headWeight: style.getPropertyValue('--head-weight'),
      fontFaces: isShown ? await fontsOf(style) : '',
    })
  }

  const answer = async ({ type, id, name, input }: Message) => {
    try {
      if (type === 'call' && !plugin.commands.includes(name))
        throw new Error(`This plugin may not use ${name}.`)
      const result =
        type === 'call'
          ? await callFor(client, plugin)(name as CommandName, input as never)
          : await client.call(type === 'keep' ? 'plugins.keep' : 'plugins.fetch', {
              ...(input as object),
              id: plugin.id,
            } as never)
      send({ type: 'result', id, result })
    } catch (error) {
      send({ type: 'result', id, error: messageOf(error) })
    }
  }

  const receive = async (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return
    const message = event.data as Message
    const { type } = message
    if (type === 'loaded') await start()
    // A page or panel can load itself again and still has the same task. An action is done only once.
    if (type === 'started' && (isShown || !isStarted)) {
      isStarted = true
      send({ type: 'hook', name: hookAt[place], payload })
    }
    if (type === 'toast') toast(`${plugin.name}: ${String(message.text).slice(0, 200)}`)
    if (type === 'done') {
      done()
      if (message.error) toast(`${plugin.name}: ${message.error.slice(0, 200)}`, { tone: 'error' })
    }
    if (type === 'height') onHeight?.(Number(message.height) || 0)
    if (type === 'call' || type === 'fetch' || type === 'keep') await answer(message)
    // The rest touches what the person is doing, so a plugin that works in the background cannot use it.
    else if (place !== 'background') reachOut(plugin, message)
  }
  addEventListener('message', receive)

  return { isDone, close: () => removeEventListener('message', receive) }
}

const frameFor = (plugin: Plugin) => {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts allow-forms')
  frame.title = plugin.name
  frame.src = new URL('./plugin.html', document.baseURI).href
  return frame
}

/** Runs one hook without showing anything, and then removes the frame again. */
async function runHidden(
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
    await Promise.race([connection.isDone, wait(60_000)])
  } finally {
    connection.close()
    frame.remove()
  }
}

export function usePlugins(): Plugin[] {
  const { data } = useData('plugins.list')
  return data?.filter(({ enabled }) => enabled) ?? []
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
    text: toText(parseContent(article.content)),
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

/** Tells plugins that asked for it about articles that have arrived while the app is open. */
export function useNewArticleHooks(): void {
  const client = useClient()
  const plugins = usePlugins().filter(({ hooks }) => hooks.newArticles)
  const list = useRef(plugins)
  list.current = plugins
  const active = plugins.length > 0
  useEffect(() => {
    if (!active) return
    let since = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = async () => {
      timer = undefined
      const [first] = list.current
      if (!first) return
      const { articles, loadedAt } = await callFor(client, first)('articles.list', {
        arrivedSince: since,
        // A feed that was just added brings its whole past along.
        since: since - 2 * 86_400_000,
        limit: 50,
      })
      since = loadedAt
      if (articles.length === 0) return
      for (const plugin of list.current) void runHidden(client, plugin, 'background', { articles })
    }
    const stop = client.subscribe((event) => {
      if (event.type === 'changed' && event.topics.includes('articles') && !event.userId)
        timer ??= setTimeout(() => void run().catch(() => {}), 5000)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [client, active])
}
