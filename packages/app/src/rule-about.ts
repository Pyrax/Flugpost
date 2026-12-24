import type { Article, Rule } from '@flugpost/core'
import { store } from './store.ts'

/** A rule someone starts from an article, such as "no more of this". Everything about rules loads only then. */
export const ruleAbout = store<{ kind: Rule['kind']; article: Article } | undefined>(undefined)
