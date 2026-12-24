import { messageOf, useClient, useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { during, toast } from '@flugpost/app/toast'
import { type Client, type CommandName, type Plugin, parseContent, toText } from '@flugpost/core'
import { complete } from '@flugpost/core/address'
import { useEffect, useMemo, useRef, useState } from 'react'
import { navigate } from '../app/router.ts'
import { mode } from '../app/theme.ts'
import { Button, Empty, saveFile, toClipboard } from '../ui/index.tsx'

/** What people type as an address, made complete, so that code can add a path to it. */
const addressesOf = ({ settings, values }: Plugin) =>
  Object.fromEntries(
    settings
      .filter(({ id, kind }) => kind === 'address' && values[id])
      .map(({ id }) => [id, complete(String(values[id])).replace(/\/+$/, '')]),
  )

let touchedAt = 0
for (const kind of ['pointerdown', 'keydown'])
  addEventListener(kind, () => (touchedAt = Date.now()), { capture: true, passive: true })

/**
 * Whether the person just clicked inside of the frame. The browser only tells that they clicked somewhere, and for five
 * seconds. A click in the app itself, such as the one that opened the plugin, must not count.
 */
const isClickInside = () =>
  navigator.userActivation?.isActive !== false && Date.now() - touchedAt > 5000

const pluginColors = [
  ...['bg', 'panel', 'raised', 'ink', 'muted', 'line', 'accent', 'on-accent', 'ai'],
  ...['alert', 'alert-fill', 'on-alert-fill'],
]

const asData = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })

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

/**
 * Plugins run in a frame without any rights: no cookies, no storage, no access to this page. The frame allows
 * network access only to the hosts the plugin named, and every command goes through the list the person agreed to.
 */
function connect(
  frame: HTMLIFrameElement,
  plugin: Plugin,
  client: Client,
  place: 'page' | 'panel' | 'action' | 'background',
  onHeight?: (height: number) => void,
) {
  const waiting = new Map<number, () => void>()
  let next = 1
  let ready: () => void
  const isReady = new Promise<void>((resolve) => {
    ready = resolve
  })
  const isShown = place === 'page' || place === 'panel'
  const send = (message: object) => frame.contentWindow?.postMessage(message, '*')

  const receive = async (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return
    const message = event.data as {
      type: string
      id: number
      name: string
      input: unknown
      text: string
      target: string
      height: number
      error?: string
    }
    if (message.type === 'loaded') {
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
    if (message.type === 'started') ready()
    if (message.type === 'toast') toast(`${plugin.name}: ${String(message.text).slice(0, 200)}`)
    if (message.type === 'done') {
      waiting.get(message.id)?.()
      if (message.error) toast(`${plugin.name}: ${message.error.slice(0, 200)}`, { tone: 'error' })
    }
    if (message.type === 'height') onHeight?.(Number(message.height) || 0)
    if (message.type === 'call' || message.type === 'fetch' || message.type === 'keep') {
      try {
        if (message.type === 'call' && !plugin.commands.includes(message.name))
          throw new Error(`This plugin may not use ${message.name}.`)
        const result =
          message.type === 'call'
            ? await client.call(message.name as CommandName, message.input as never)
            : await client.call(message.type === 'keep' ? 'plugins.keep' : 'plugins.fetch', {
                ...(message.input as object),
                id: plugin.id,
              } as never)
        send({ type: 'result', id: message.id, result })
      } catch (error) {
        send({ type: 'result', id: message.id, error: messageOf(error) })
      }
    }
    // These touch what the person is doing, so a plugin that works in the background cannot use them.
    if (place === 'background') return
    /** An address can carry away what the code has read, so only a click opens one. Our own plugins need no second one. */
    const ask = (question: string, label: string, run: () => void) => {
      if (
        plugin.source === 'flugpost'
          ? navigator.userActivation?.isActive !== false
          : isClickInside()
      )
        run()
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
  addEventListener('message', receive)

  return {
    /** Calls a hook of the plugin and waits until it is done. */
    async hook(name: string, payload: unknown): Promise<void> {
      await isReady
      const id = next++
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 60_000)
        waiting.set(id, () => {
          clearTimeout(timer)
          resolve()
        })
        send({ type: 'hook', id, name, payload })
      })
      waiting.delete(id)
    },
    close: () => removeEventListener('message', receive),
  }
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
  hook: 'articleAction' | 'newArticles',
  payload: unknown,
): Promise<void> {
  const frame = frameFor(plugin)
  frame.hidden = true
  const connection = connect(
    frame,
    plugin,
    client,
    hook === 'articleAction' ? 'action' : 'background',
  )
  document.body.append(frame)
  try {
    await Promise.race([
      connection.hook(hook, payload),
      new Promise((resolve) => setTimeout(resolve, 60_000)),
    ])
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
async function describe(client: Client, id: string) {
  // This may load the whole text, which then counts for everything.
  const file = await client.call('markdown.get', { articleId: id })
  const article = await client.call('articles.get', { id })
  const { title, url, excerpt, author, publishedAt, feedTitle, lang, words, tags } = article
  return {
    ...{ id, title, url, excerpt, author, publishedAt, feedTitle, lang, words, tags },
    markdown: file.content,
    text: toText(parseContent(article.content)),
  }
}

export async function runArticleAction(client: Client, plugin: Plugin, action: string, id: string) {
  try {
    const article = await describe(client, id)
    await during(
      t('{name} is working', { name: plugin.name }),
      runHidden(client, plugin, 'articleAction', { action, article }),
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
    const connection = connect(frame, plugin, client, 'page')
    box.current.replaceChildren(frame)
    void connection.hook('page', {})
    return () => {
      connection.close()
      frame.remove()
    }
  }, [plugin?.id, plugin?.code, plugin?.values, client, now])
  if (!plugin)
    return (
      <div className="page-fill panel">
        <Empty
          title={t('This plugin is not installed')}
          action={
            <Button onClick={() => navigate({ view: 'settings', id: 'plugins' })}>
              {t('Plugins')}
            </Button>
          }
        />
      </div>
    )
  return (
    <div className="page-fill panel">
      <div ref={box} className="m-0.5 min-h-0 flex-1" />
    </div>
  )
}

/** The places of plugins below the text of an article. They all share one look at it. */
export function ArticlePanels({ id }: { id: string }) {
  const client = useClient()
  const plugins = usePlugins().filter(({ hooks }) => hooks.articlePanel)
  const isUsed = plugins.length > 0
  const about = useMemo(() => (isUsed ? describe(client, id) : undefined), [client, id, isUsed])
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
    const frame = frameFor(plugin)
    frame.className = 'size-full border-0'
    void about
      .then((article) => {
        if (!box.current) return
        connection = connect(frame, plugin, client, 'panel', setHeight)
        box.current.replaceChildren(frame)
        return connection.hook('articlePanel', { article })
      })
      .catch(() => {})
    return () => {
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
      const { articles, loadedAt } = await client.call('articles.list', {
        arrivedSince: since,
        // A feed that was just added brings its whole past along.
        since: since - 2 * 86_400_000,
        limit: 50,
      })
      since = loadedAt
      if (articles.length === 0) return
      for (const plugin of list.current) void runHidden(client, plugin, 'newArticles', { articles })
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
