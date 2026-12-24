import { queries } from '@flugpost/app/data'
import type { CommandName } from '@flugpost/core'
import type { Query } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { Loading, Problem } from './index.tsx'

const onQueries = (changed: () => void) => queries.getQueryCache().subscribe(changed)

/** Stands for a page until these commands have answered. When one of them fails, it says why and offers another try. */
export function Waiting({ for: names }: { for: CommandName[] }) {
  const failed = {
    type: 'active' as const,
    predicate: ({ queryKey: [name], state }: Query) =>
      state.status === 'error' && names.includes(name as CommandName),
  }
  const first = useSyncExternalStore(onQueries, () => queries.getQueryCache().findAll(failed)[0])
  if (!first?.state.error) return <Loading />
  return <Problem error={first.state.error} retry={() => void queries.refetchQueries(failed)} />
}
