import { queries, useMarks, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Article, ArticleRow } from '@flugpost/core'
import { saveFile } from '../ui/index.tsx'

/** Everything one can do with an article, used by the reader, the lists and the keyboard. */
export function useArticleActions() {
  const run = useRun()
  const marks = useMarks()

  const markdown = async (id: string) => run('markdown.get', { articleId: id })

  return {
    ...marks,
    openOriginal: ({ url }: Pick<ArticleRow, 'url'>) => {
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
    },
    async copyLink({ url }: Pick<ArticleRow, 'url'>) {
      if (url) await copy(url, t('Link copied'))
    },
    async copyMarkdown(id: string) {
      const file = await markdown(id)
      if (file) await copy(file.content, t('Copied as Markdown'))
    },
    async saveMarkdown(id: string) {
      const file = await markdown(id)
      if (file) saveFile(file.path.split('/').at(-1) ?? 'article.md', file.content, 'text/markdown')
    },
    async openInObsidian(id: string, vault: string) {
      const file = await markdown(id)
      if (!file) return
      const target = new URLSearchParams({ file: file.path.replace(/\.md$/, '') })
      if (vault) target.set('vault', vault)
      // Long texts do not fit into an address on every system, so they travel over the clipboard.
      if (file.content.length < 6000) target.set('content', file.content)
      else {
        await navigator.clipboard.writeText(file.content)
        target.set('clipboard', 'true')
      }
      location.href = `obsidian://new?${target.toString().replace(/\+/g, '%20')}`
    },
    async loadFull(article: Article) {
      const full = await run('articles.loadFull', { id: article.id })
      if (full) queries.setQueryData(['articles.get', { id: article.id }], full)
    },
    async rewrite(
      id: string,
      style: 'translate' | 'shorten' | 'simplify' | 'points',
      language?: string,
    ) {
      const article = await run('articles.rewrite', { id, style, language })
      if (article) queries.setQueryData(['articles.get', { id }], article)
      return article
    },
  }
}

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    toast(t('The browser did not allow copying.'), { tone: 'error' })
  }
}
