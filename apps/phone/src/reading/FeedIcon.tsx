import type { Feed } from '@flugpost/core'
import { useState } from 'react'

/** The sign of a website, or the first letter of its name. */
export function FeedIcon({ feed }: { feed: Pick<Feed, 'title' | 'iconUrl'> }) {
  const [broken, setBroken] = useState(false)
  const size = { width: '24px', height: '24px', flexShrink: 0, borderRadius: '4px' }
  return feed.iconUrl && !broken ? (
    <image
      src={feed.iconUrl}
      mode="aspectFit"
      style={size}
      accessibility-element={false}
      binderror={() => setBroken(true)}
    />
  ) : (
    <view
      className="flex items-center justify-center bg-soft"
      style={size}
      accessibility-elements-hidden={true}
    >
      <text className="font-strong text-muted text-xs">
        {feed.title.trim()[0]?.toUpperCase() ?? ''}
      </text>
    </view>
  )
}
