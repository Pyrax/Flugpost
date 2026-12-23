import { messageOf, useClient, useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Client, CommandName, Plugin } from '@flugpost/core'
import { useEffect, useRef } from 'react'
import { mode } from '../app/theme.ts'
import { Empty } from '../ui/index.tsx'

/**
 * Plugins run in a frame without any rights: no cookies, no storage, no access to this page. The frame allows
 * network access only to the hosts the plugin named, and every command goes through the list the person agreed to.
 */
function connect(frame: HTMLIFrameElement, plugin: Plugin, client: Client) {
  const waiting = new Map<number, () => void>()
  let next = 1
  let ready: () => void
  const isReady = new Promise<void>((resolve) => {
    ready = resolve
  })
  const send = (message: object) => frame.contentWindow?.postMessage(message, '*')

  const receive = async (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return
    const message = event.data as {
      type: string
      id: number
      name: string
      input: unknown
      text: string
      error?: string
    }
    if (message.type === 'loaded') {
      const style = getComputedStyle(document.documentElement)
      const colors = Object.fromEntries(
        ['bg', 'panel', 'raised', 'ink', 'muted', 'line', 'accent', 'on-accent', 'ai'].map(
          (name) => [name, style.getPropertyValue(`--${name}`)],
        ),
      )
      send({
        type: 'start',
        code: plugin.code,
        hosts: plugin.hosts,
        mode: mode.get(),
        colors,
        font: style.getPropertyValue('--body'),
      })
    }
    if (message.type === 'started') ready()
    if (message.type === 'toast') toast(`${plugin.name}: ${String(message.text).slice(0, 200)}`)
    if (message.type === 'done') {
      waiting.get(message.id)?.()
      if (message.error) toast(`${plugin.name}: ${message.error.slice(0, 200)}`, { tone: 'error' })
    }
    if (message.type === 'call') {
      const allowed = plugin.commands.includes(message.name)
      try {
        if (!allowed) throw new Error(`This plugin may not use ${message.name}.`)
        const result = await client.call(message.name as CommandName, message.input as never)
        send({ type: 'result', id: message.id, result })
      } catch (error) {
        send({ type: 'result', id: message.id, error: messageOf(error) })
      }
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
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.title = plugin.name
  frame.src = new URL('./plugin.html', document.baseURI).href
  return frame
}

/** Runs one hook without showing anything, and then removes the frame again. */
async function runHidden(
  client: Client,
  plugin: Plugin,
  hook: string,
  payload: unknown,
): Promise<void> {
  const frame = frameFor(plugin)
  frame.hidden = true
  const connection = connect(frame, plugin, client)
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

export async function runArticleAction(client: Client, plugin: Plugin, action: string, id: string) {
  try {
    const [article, file] = await Promise.all([
      client.call('articles.get', { id }),
      client.call('markdown.get', { articleId: id }),
    ])
    const { title, url, excerpt, author, publishedAt, feedTitle } = article
    await runHidden(client, plugin, 'articleAction', {
      action,
      article: { id, title, url, excerpt, author, publishedAt, feedTitle, markdown: file.content },
    })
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
    const connection = connect(frame, plugin, client)
    box.current.replaceChildren(frame)
    void connection.hook('page', {})
    return () => {
      connection.close()
      frame.remove()
    }
  }, [plugin?.id, plugin?.code, client, now])
  if (!plugin) return <Empty title={t('This plugin is not installed')} />
  return <div ref={box} className="panel size-full overflow-hidden" />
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
      const { articles } = await client.call('articles.list', { since, limit: 50 })
      if (articles.length === 0) return
      since = Math.max(...articles.map(({ publishedAt }) => publishedAt))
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
