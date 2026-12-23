import type { ReactNode } from 'react'
import { useRef } from 'react'
import { Spinner } from './index.tsx'

/** Pull the list down to look for new articles. */
export function Refreshable({
  enabled = true,
  onRefresh,
  children,
}: {
  enabled?: boolean
  onRefresh: () => Promise<void>
  children: ReactNode
}) {
  const id = useRef(`refresh-${Math.random().toString(36).slice(2, 9)}`)
  if (__WEB__) return children
  return (
    <refresh
      id={id.current}
      className="h-full w-full"
      enable-refresh={enabled}
      bindstartrefresh={async () => {
        await onRefresh()
        lynx
          .createSelectorQuery()
          .select(`#${id.current}`)
          .invoke({ method: 'finishRefresh' })
          .exec()
      }}
    >
      <refresh-header className="flex w-full flex-row items-center justify-center py-5">
        <Spinner />
      </refresh-header>
      {children}
    </refresh>
  )
}
