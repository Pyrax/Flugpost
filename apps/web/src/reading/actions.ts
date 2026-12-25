import { useClient, useMarks, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { readsOriginal } from '@flugpost/app/original'
import { toast } from '@flugpost/app/toast'
import type { ArticleRow } from '@flugpost/core'
import { openProgram } from '../app/platform.ts'
import { saveFile, toClipboard } from '../ui/index.tsx'

/** Whether the system has a place to choose where something goes. */
export const canShare = () => 'share' in navigator

/** Opens a website. The apps give it to the browser of the person. */
export const openPage = (url: string) => void window.open(url, '_blank', 'noopener,noreferrer')

/** Everything one can do with an article, used by the reader, the lists and the keyboard. */
export function useArticleActions() {
  const client = useClient()
  const marks = useMarks()
  const files = useFiles('articleId')
  return {
    ...marks,
    ...files,
    /** Reading on the website counts as reading, like here. */
    openOriginal(article: Pick<ArticleRow, 'id' | 'url' | 'read' | 'others'>) {
      if (!article.url) return
      openPage(article.url)
      if (!article.read) void marks.readStory(article, true, true)
      void client.call('articles.track', { id: article.id }).catch(() => {})
    },
    share({ title, url }: Pick<ArticleRow, 'title' | 'url'>) {
      if (url) void navigator.share({ title, url }).catch(() => {})
    },
    async copyLink({ url }: Pick<ArticleRow, 'url'>) {
      if (url) await copy(url, t('Link copied'))
    },
  }
}

/** Everything one can do with an article or a summary as a file. */
export function useFiles(of: 'articleId' | 'summaryId') {
  const run = useRun()
  const markdown = (id: string) => run('markdown.get', { [of]: id })
  /** The one of its versions that is on the screen. */
  const shown = (id: string) =>
    run('markdown.get', { [of]: id, version: readsOriginal({ id }) ? 'original' : 'ai' })
  return {
    async copyMarkdown(id: string) {
      const content = shown(id).then((file) => (file ? file.content : undefined))
      if (await toClipboard(content)) toast(t('Copied as Markdown'))
    },
    async saveMarkdown(id: string) {
      const file = await shown(id)
      if (file) saveFile(file.path.split('/').at(-1) ?? 'article.md', file.content, 'text/markdown')
    },
    /** The same file that is written there by itself. */
    async openInObsidian(id: string, vault: string) {
      const file = await markdown(id)
      if (!file) return
      const target = new URLSearchParams({ file: file.path.replace(/\.md$/, '') })
      if (vault) target.set('vault', vault)
      // Long texts do not fit into an address on every system, so they travel over the clipboard.
      if (file.content.length < 6000) target.set('content', file.content)
      else {
        if (!(await toClipboard(file.content))) return
        target.set('clipboard', 'true')
      }
      openProgram(`obsidian://new?${target.toString().replace(/\+/g, '%20')}`)
    },
  }
}

export async function copy(text: string, done: string) {
  if (await toClipboard(text)) toast(done)
}
