import { t } from '@flugpost/app/language'
import { PanelLeft } from 'lucide-react'
import { isAsking } from '../app/asking.ts'
import { treeOpen, treeOver } from '../app/beside.ts'
import { useColumns, useSingle } from '../app/platform.ts'
import { IconButton } from '../ui/index.tsx'

/** Whether the feeds show, beside the list or above it. The assistant needs their room for itself. */
export function useTree() {
  const isAsked = isAsking.use()
  const hasRoom = useColumns() && !isAsked
  const isBeside = treeOpen.use()
  const isOver = treeOver.use()
  // A phone has a page for the feeds.
  const isSingle = useSingle()
  return {
    hasRoom,
    isSingle,
    isOpen: hasRoom ? isBeside : isOver && !isSingle,
    show: (isShown: boolean) => (hasRoom ? treeOpen : treeOver).set(isShown),
  }
}

export function TreeToggle() {
  const { isSingle, isOpen, show } = useTree()
  if (isSingle) return null
  return (
    <IconButton
      label={t(isOpen ? 'Hide feeds' : 'Show feeds')}
      aria-expanded={isOpen}
      className="-ms-3"
      onClick={() => show(!isOpen)}
    >
      <PanelLeft className="size-[1.15rem]" />
    </IconButton>
  )
}
