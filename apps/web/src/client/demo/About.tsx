import { t } from '@flugpost/app/language'
import { about } from '@flugpost/app/settings'
import { pathOf } from '../../app/router.ts'
import { Button, useConfirm } from '../../ui/index.tsx'
import { Section } from '../../views/settings/parts.tsx'
import { choose } from '../browser/choice.ts'
import { isKept, startOver } from './keep.ts'

const differences = [
  'It reads any website with a feed. The demo loads nothing from the web.',
  'You choose the AI, or none at all. The demo has prepared answers.',
  'Sync, mailboxes and connections reach other services. Here you can only look at them.',
  'Plugins add more to it. Here, those that ask other websites find nothing.',
  'It looks for news and alerts in the background, not only while a page is open.',
]

/** Said where people would enter a key that they made for it. */
export const DemoNote = ({ page }: { page: string }) =>
  ['ai', 'sync', 'connect'].includes(page) && (
    <p className="my-2 max-w-[62ch] text-[0.9375rem] leading-relaxed">
      {t('Nothing can be connected in this demo. Please enter no real keys or passwords.')}{' '}
      <a href={pathOf({ view: 'settings', id: 'demo' })} className="link">
        {t('What the full app does')}
      </a>
    </p>
  )

/** What visitors of the demo have to know, and the way to the real app. */
export function AboutDemo() {
  const isSafe = isKept.use()
  const [dialog, confirm] = useConfirm()
  return (
    <>
      <Section
        about={t(
          'Flugpost is a free and open-source feed reader. It brings the news of all your websites together, on your own device or server. There is no app to download yet: start in this browser, run it on your server or in your Cloudflare account, or build the app for Linux or Android.',
        )}
      >
        <div className="flex flex-wrap gap-2">
          <Button look="solid" onClick={() => choose('own')}>
            {t('Start in this browser')}
          </Button>
          <a
            href={`${about.source}#get-it`}
            className="button button-line"
            target="_blank"
            rel="noopener"
          >
            {t('Get Flugpost')}
          </a>
        </div>
      </Section>
      <Section title={t('What the full app does')}>
        <ul className="grid max-w-[62ch] list-disc gap-1.5 ps-5 text-[0.9375rem] leading-relaxed">
          {differences.map((text) => (
            <li key={text}>{t(text)}</li>
          ))}
        </ul>
      </Section>
      <Section
        title={t('Your changes')}
        about={t(
          isSafe
            ? 'All outlets and news in this demo are invented. What you change stays in this browser, and nothing is sent anywhere.'
            : 'All outlets and news in this demo are invented. Your browser keeps nothing for this page, so what you change lasts until you close it.',
        )}
      >
        <Button
          onClick={async () => {
            const yes = await confirm({
              title: t('Reset the demo?'),
              text: t(
                'Everything you changed is forgotten, and the demo is like on your first visit.',
              ),
              action: t('Reset'),
            })
            if (yes) await startOver()
          }}
        >
          {t('Reset the demo')}
        </Button>
      </Section>
      {dialog}
    </>
  )
}
