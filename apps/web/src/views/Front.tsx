import { type ReactNode, useEffect, useState } from 'react'
import { look } from '../app/theme.ts'
import { loadTheme } from '../themes/index.ts'
import type { ThemeModule } from '../themes/types.ts'
import { Loading } from '../ui/index.tsx'

/** The frame of a page in front of the app, with the place of the theme behind it. */
export function Front({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeModule>()
  useEffect(() => {
    void loadTheme(look.get().theme).then(setTheme)
  }, [])
  if (!theme) return <Loading />
  const { Scene } = theme
  return (
    <div className="app" data-view="welcome" data-kind="welcome">
      <Scene view="settings" reading={false} />
      <header className="top">
        <span className="brand">Flugpost</span>
      </header>
      <main className="main page grid place-items-center">{children}</main>
    </div>
  )
}
