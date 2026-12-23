import { queries, useMarks, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Article, ArticleRow } from '@flugpost/core'
import { bridge } from '../native.ts'

export const openLink = (url: string) => bridge().openLink(url)

export function copy(text: string, done: string) {
  bridge().copy(text)
  toast(done)
}

/** Everything one can do with an article, used by the reader and the lists. */
export function useArticleActions() {
  const run = useRun()
  const marks = useMarks()

  const markdown = (id: string) => run('markdown.get', { articleId: id })

  return {
    ...marks,
    openOriginal: ({ url }: Pick<ArticleRow, 'url'>) => {
      if (url) openLink(url)
    },
    copyLink({ url }: Pick<ArticleRow, 'url'>) {
      if (url) copy(url, t('Link copied'))
    },
    share({ title, url }: Pick<ArticleRow, 'title' | 'url'>) {
      if (url) bridge().share(title ? `${title}\n${url}` : url)
    },
    async copyMarkdown(id: string) {
      const file = await markdown(id)
      if (file) copy(file.content, t('Copied as Markdown'))
    },
    async saveMarkdown(id: string) {
      const file = await markdown(id)
      if (file) bridge().saveText(file.path.split('/').at(-1) ?? 'article.md', file.content)
    },
    async openInObsidian(id: string, vault: string) {
      const file = await markdown(id)
      if (!file) return
      const parts = [`file=${encodeURIComponent(file.path.replace(/\.md$/, ''))}`]
      if (vault) parts.push(`vault=${encodeURIComponent(vault)}`)
      // Long texts do not fit into an address, so they travel over the clipboard.
      if (file.content.length < 6000) parts.push(`content=${encodeURIComponent(file.content)}`)
      else {
        bridge().copy(file.content)
        parts.push('clipboard=true')
      }
      openLink(`obsidian://new?${parts.join('&')}`)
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
