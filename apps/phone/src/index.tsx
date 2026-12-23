import './web/index.ts'
import './setup.ts'
import './app.css'
import { ClientContext, queries } from '@flugpost/app/data'
import type { Client } from '@flugpost/core'
import { root } from '@lynx-js/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { App, Main, Start } from './App.tsx'
import { startClient, workInBackground } from './client.ts'
import { bridge } from './native.ts'
import { surroundings } from './phone.ts'

function Flugpost() {
  const [client, setClient] = useState<Client>()
  useEffect(() => {
    void startClient().then(setClient)
  }, [])
  return (
    <App>
      {client ? (
        <ClientContext value={client}>
          <QueryClientProvider client={queries}>
            <Main />
          </QueryClientProvider>
        </ClientContext>
      ) : (
        <Start />
      )}
    </App>
  )
}

if (surroundings().background) {
  if (__BACKGROUND__) void workInBackground().finally(() => bridge().finished())
} else root.render(<Flugpost />)
