import { useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import type { Input } from '@flugpost/core'
import { saveText } from '../files.ts'
import { bridge } from '../native.ts'
import { copy, openLink } from './actions.ts'

/** An article or a summary as a Markdown file, for other programs. */
export function useFiles(what: Input<'markdown.get'>) {
  const run = useRun()
  const load = () => run('markdown.get', what)
  return {
    async copy() {
      const file = await load()
      if (file) copy(file.content, t('Copied as Markdown'))
    },
    async save() {
      const file = await load()
      if (file) saveText(file.path.split('/').at(-1) ?? 'flugpost.md', file.content)
    },
    async openInObsidian(vault: string) {
      const file = await load()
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
  }
}
