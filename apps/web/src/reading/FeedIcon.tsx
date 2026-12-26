import type { Feed } from '@flugpost/core'
import { ChevronRight } from 'lucide-react'
import { find, lose, useLost } from '../app/lost.ts'
import { cx } from '../ui/index.tsx'

/** The icon of a website, or its first letter. */
export function FeedIcon({
  feed,
  className,
}: {
  feed: Pick<Feed, 'title' | 'iconUrl'>
  className?: string
}) {
  const { iconUrl } = feed
  const isLost = useLost(iconUrl)
  return iconUrl && !isLost ? (
    <img
      src={iconUrl}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onLoad={() => find(iconUrl)}
      onError={() => lose(iconUrl)}
      className={cx('size-4 flex-none rounded-[3px] object-contain', className)}
    />
  ) : (
    <span
      aria-hidden
      className={cx(
        'grid size-4 flex-none place-items-center rounded-[3px] bg-current/10 font-semibold text-[0.6rem]',
        className,
      )}
    >
      <span className="text-current">{[...feed.title.trim()][0]?.toUpperCase()}</span>
    </span>
  )
}

/** The arrow in front of a folder. It points down when the feeds of the folder show below. */
export const FoldArrow = ({ isOpen, className }: { isOpen: boolean; className?: string }) => (
  <ChevronRight
    aria-hidden
    className={cx('flex-none opacity-70 md:transition-transform', isOpen && 'rotate-90', className)}
  />
)
