import { t } from '@flugpost/app/language'
import { useEffect, useState } from 'react'
import { ArticleList } from '../reading/List.tsx'
import { Field } from '../ui/index.tsx'

/** Finds words in titles and full texts while someone types. */
export function Search() {
  const [text, setText] = useState('')
  const [words, setWords] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setWords(text.trim()), 260)
    return () => clearTimeout(timer)
  }, [text])
  return (
    <ArticleList
      route={{ view: 'search', id: words || undefined }}
      search={
        <view className="min-w-0 flex-1">
          <Field
            value={text}
            onChange={setText}
            onDone={(text) => setWords(text.trim())}
            placeholder={t('Search')}
            done="search"
            autoFocus
            onScene
            look="on-scene-field text-scene text-lg px-1"
          />
        </view>
      }
    />
  )
}
