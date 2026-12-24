import { codeOf } from '@flugpost/core/ai/names'
import { t } from './language.ts'

/** Why no whole article is translated into this language, if so. */
export function problemWith(language: string): string | undefined {
  if (!language.trim()) return t('Enter a language above first.')
  return codeOf(language)
    ? undefined
    : t('Flugpost does not know the language above. Write it like “German” or “Deutsch”.')
}
