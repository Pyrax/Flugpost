import { t } from '@flugpost/app/language'
import { useEffect, useState } from 'react'
import { look } from '../app/theme.ts'
import { loadTheme } from '../themes/index.ts'
import type { ThemeModule } from '../themes/types.ts'
import { Loading } from '../ui/index.tsx'

/** The code in an address such as https://server/#/connect/CODE. It leaves the address and the history at once. */
export function takeCode(): string | undefined {
  const code = /^#\/connect\/([\w-]{20,})$/.exec(location.hash)?.[1]
  if (code) history.replaceState(null, '', './#/connect')
  return code
}

/** What the camera of a phone opens: the way from the browser into the app. */
export function ForPhone({ code }: { code: string }) {
  const [theme, setTheme] = useState<ThemeModule>()
  useEffect(() => {
    void loadTheme(look.get().theme).then(setTheme)
  }, [])
  if (!theme) return <Loading />
  const { Scene } = theme
  const address = new URL('./', location.href).href.replace(/#.*$/, '')
  return (
    <div className="app" data-view="welcome" data-kind="welcome">
      <Scene view="settings" reading={false} />
      <header className="top">
        <span className="brand">Flugpost</span>
      </header>
      <main className="main page grid place-items-center">
        <div className="panel page-panel grid w-full max-w-md gap-4">
          <div>
            <h1 className="head text-3xl">{t('Connect this phone')}</h1>
            <p className="mt-1.5 text-muted leading-relaxed">
              {t('The app then shows the same feeds and articles as this server.')}
            </p>
          </div>
          <a
            className="button button-solid justify-self-start"
            href={`flugpost://connect?${new URLSearchParams({ url: address, key: code })}`}
          >
            {t('Open the app')}
          </a>
          <p className="text-muted leading-relaxed">
            {t('Nothing happens? Then the app is not on this phone yet.')}{' '}
            <a className="link" href="https://github.com/Pyrax/Flugpost#get-it">
              {t('How to get the app')}
            </a>
            <br />
            <a className="link" href="./">
              {t('Stay in the browser')}
            </a>
          </p>
        </div>
      </main>
    </div>
  )
}
