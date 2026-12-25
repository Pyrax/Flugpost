import { queries, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Output } from '@flugpost/core'
import { type RefObject, useEffect, useRef } from 'react'
import { platform } from '../app/platform.ts'
import { parseRoute } from '../app/router.ts'

const feedAt = (target: EventTarget | null) => {
  const row = target instanceof Element ? target.closest('.tree-row[href]') : null
  const { view, id } = parseRoute(row?.getAttribute('href') ?? '')
  return view === 'feed' ? id : undefined
}

/** Drags a feed into another folder of the tree, or out of all folders. */
export function useDrag(tools: RefObject<HTMLElement | null>): void {
  const run = useRun()
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    const box = tools.current?.parentElement
    if (!box) return
    let dragged: string | undefined
    let goal: HTMLElement | undefined
    const mark = (next?: HTMLElement) => {
      goal?.removeAttribute('data-goal')
      goal = next
      next?.setAttribute('data-goal', '')
    }
    const move = async (id: string, folderId: string | null, isUndo = false) => {
      const list = queries.getQueryData<Output<'feeds.list'>>(['feeds.list', {}])
      const feed = list?.feeds.find((feed) => feed.id === id)
      const before = feed?.folderId ?? null
      if (!feed || before === folderId) return
      if ((await latest.current('feeds.update', { id, folderId })) === false || isUndo) return
      const folder = list?.folders.find((folder) => folder.id === folderId)?.name
      const text = folder
        ? t('{feed} is now in {folder}', { feed: feed.title, folder })
        : t('{feed} is now in no folder', { feed: feed.title })
      toast(text, { undo: () => void move(id, before, true) })
    }
    let scrolling: ReturnType<typeof setInterval> | undefined
    /** Scrolls while a feed is held at the upper or lower edge. Browsers do that by themselves, but not a bare WebKit. */
    const scrollAt = (y?: number) => {
      clearInterval(scrolling)
      if (y === undefined || platform().kind !== 'desktop') return
      const { top, bottom } = box.getBoundingClientRect()
      const step = y < top + 40 ? -9 : y > bottom - 40 ? 9 : 0
      if (step) scrolling = setInterval(() => box.scrollBy(0, step), 20)
    }
    const onStart = ({ target, dataTransfer }: DragEvent) => {
      dragged = feedAt(target)
      if (dragged && dataTransfer) dataTransfer.effectAllowed = 'move'
    }
    const onOver = (event: DragEvent) => {
      const next = event.target instanceof Element && event.target.closest('[data-folder]')
      mark(dragged && next instanceof HTMLElement ? next : undefined)
      if (dragged) scrollAt(event.clientY)
      if (!goal) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    }
    const onDrop = (event: DragEvent) => {
      if (!dragged || !goal) return
      event.preventDefault()
      void move(dragged, goal.dataset.folder || null)
    }
    const onEnd = () => {
      mark()
      scrollAt()
      dragged = undefined
    }
    const listeners = new AbortController()
    const { signal } = listeners
    box.addEventListener('dragstart', onStart, { signal })
    box.addEventListener('dragenter', onOver, { signal })
    box.addEventListener('dragover', onOver, { signal })
    box.addEventListener('drop', onDrop, { signal })
    box.addEventListener('dragend', onEnd, { signal })
    return () => {
      onEnd()
      listeners.abort()
    }
  }, [tools])
}
