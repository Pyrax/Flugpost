import { t } from '@flugpost/app/language'
import { Front } from './Front.tsx'

/** The code in an address such as https://server/#/connect/CODE. It leaves the address and the history at once. */
export function takeCode(): string | undefined {
  const code = /^#\/connect\/([\w-]{20,})$/.exec(location.hash)?.[1]
  if (code) history.replaceState(null, '', './#/connect')
  return code
}

/** What the camera of a phone opens: the way from the browser into the app. */
export const ForPhone = ({ code }: { code: string }) => (
  <Front>
    <div className="panel page-panel grid w-full max-w-md gap-4">
      <div>
        <h1 className="head text-3xl">{t('Connect this phone')}</h1>
        <p className="mt-1.5 text-muted leading-relaxed">
          {t('The app then shows the same feeds and articles as this server.')}
        </p>
      </div>
      <a
        className="button button-solid justify-self-start"
        href={`flugpost://connect?${new URLSearchParams({ url: new URL('./', location.href).href, key: code })}`}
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
  </Front>
)
