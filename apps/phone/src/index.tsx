import './web/index.ts'
import './setup.ts'
import './app.css'
import { ClientContext, queries } from '@flugpost/app/data'
import { unpackFront } from '@flugpost/app/front'
import { root, useInitData } from '@lynx-js/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { App, Main } from './App.tsx'
import { earlyClient, workInBackground } from './client.ts'
import { bridge } from './native.ts'
import { surroundings } from './phone.ts'

declare module '@lynx-js/react' {
  interface InitData {
    /** What Home showed last, see packFront. Missing when something else opens first. */
    front?: string
  }
}

const client = earlyClient()

/**
 * Lynx draws the first screen on the main thread, before the other thread with the engine has even started. Both begin
 * with what Home showed last, so the page is complete in its first frame and stays as it is.
 */
function Flugpost() {
  const { front = '' } = useInitData()
  useState(() => unpackFront(front))
  return (
    <App>
      <ClientContext value={client}>
        <QueryClientProvider client={queries}>
          <Main />
        </QueryClientProvider>
      </ClientContext>
    </App>
  )
}

if (surroundings().background) {
  if (__BACKGROUND__) void workInBackground().finally(() => bridge().finished())
} else root.render(<Flugpost />)
