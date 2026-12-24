import { useRun } from '@flugpost/app/data'
import { play } from '@flugpost/app/feedback'
import {
  foundAbout,
  languageFrom,
  languageNames,
  useAddFeed,
  useFirstFeeds,
} from '@flugpost/app/feeds'
import { plural, t } from '@flugpost/app/language'
import { toasts } from '@flugpost/app/toast'
import { languages } from '@flugpost/core'
import { ArrowRight, Check, Plus } from 'lucide'
import { type ReactNode, useEffect, useState } from 'react'
import { useOpmlFiles } from '../files.ts'
import { around } from '../look.ts'
import { surroundings } from '../phone.ts'
import { stepBack } from '../router.ts'
import { useTheme } from '../themes/index.ts'
import { Button, cx, Field, Icon, Segments, showOnScreen, Tap } from '../ui/index.tsx'
import { Chip } from './Discover.tsx'
import { ThemePicker } from './settings/Appearance.tsx'

/** Two questions, both can be skipped: what to read, and how it should look. */
export function Welcome({ onDone, onSync }: { onDone: () => void; onSync: () => void }) {
  const [step, setStep] = useState<'feeds' | 'look'>('feeds')
  const run = useRun()
  useEffect(() => {
    if (step === 'feeds') return
    stepBack.now = () => setStep('feeds')
    return () => {
      stepBack.now = undefined
    }
  }, [step])
  if (step === 'feeds')
    return (
      <ChooseFeeds
        onSkip={onDone}
        onSync={onSync}
        onNext={() => {
          void run('feeds.refresh', {})
          toasts.set([])
          setStep('look')
        }}
      />
    )
  return (
    <Step
      key="look"
      title={t('Choose a look')}
      about={t('Each theme has its own place, layout and sounds. You can change it at any time.')}
      action={
        <Button
          look="solid"
          icon={ArrowRight}
          onTap={() => {
            play('news')
            onDone()
          }}
        >
          {t('Start reading')}
        </Button>
      }
    >
      <ThemePicker />
    </Step>
  )
}

function Step({
  title,
  about,
  action,
  onSkip,
  children,
}: {
  title: string
  about: string
  action: ReactNode
  onSkip?: () => void
  children: ReactNode
}) {
  const { Scene, Brand } = useTheme()
  const { insets } = around.use()
  return (
    <view className="relative flex h-full flex-col overflow-hidden bg-bg">
      <Scene />
      <scroll-view className="min-h-0 flex-1" scroll-orientation="vertical">
        <view
          className="flex flex-row items-center justify-between pr-2 pl-5"
          style={{ paddingTop: `${insets.top}px`, height: `${insets.top + 62}px` }}
        >
          <Brand />
          {onSkip ? (
            <Tap onTap={onSkip} className="px-3 py-3">
              <text className="font-strong text-base text-scene">{t('Skip')}</text>
            </Tap>
          ) : null}
        </view>
        <view style={{ height: '110px' }} />
        <view
          className="flex flex-col gap-6 bg-panel px-5 pt-7 pb-8"
          style={{ borderTopLeftRadius: '12px', borderTopRightRadius: '12px', minHeight: '640px' }}
        >
          <view className="flex flex-col gap-2">
            <text
              className="font-head text-3xl text-ink leading-head tracking-head"
              accessibility-traits="header"
            >
              {title}
            </text>
            <text className="text-base text-muted leading-normal">{about}</text>
          </view>
          {children}
        </view>
      </scroll-view>
      <view
        className="border-line border-t bg-panel px-5 pt-3"
        style={{ paddingBottom: `${insets.bottom + 12}px` }}
      >
        {action}
      </view>
    </view>
  )
}

function ChooseFeeds({
  onNext,
  onSkip,
  onSync,
}: {
  onNext: () => void
  onSkip: () => void
  onSync: () => void
}) {
  const opml = useOpmlFiles()
  const feeds = useFirstFeeds(languageFrom([surroundings().language]))
  const website = useAddFeed()
  const { count, already, chosen } = feeds
  useEffect(() => {
    if (website.found) showOnScreen('found-0')
  }, [website.found])
  return (
    <Step
      key="feeds"
      title={t('What do you want to read?')}
      about={t(
        'Websites announce their new articles in a feed, and Flugpost collects them. Pick a few topics to start with. You can add any website later.',
      )}
      onSkip={onSkip}
      action={
        <Button
          look={count === 0 && already.length === 0 ? 'line' : 'solid'}
          icon={ArrowRight}
          busy={feeds.busy}
          onTap={async () => {
            if (count === 0 || (await feeds.add())) onNext()
          }}
        >
          {count > 0
            ? plural(count, 'Add {n} feed', 'Add {n} feeds')
            : already.length > 0
              ? t('Continue')
              : t('Continue without feeds')}
        </Button>
      }
    >
      <Tap onTap={onSync} className="-mt-2 pb-1">
        <text className="text-base text-muted leading-normal">
          {`${t('Already using Flugpost elsewhere?')} `}
          <text className="text-accent">{t('Connect this device')}</text>
        </text>
      </Tap>
      <Segments
        value={feeds.language}
        options={languages.map((code) => [code, languageNames[code]])}
        onChange={feeds.setLanguage}
      />
      <view className="flex flex-row flex-wrap gap-2">
        {feeds.topics.map((topic) => (
          <Chip
            key={topic}
            label={t(topic)}
            on={chosen.includes(topic)}
            mark
            onTap={() => {
              play('move')
              feeds.toggleTopic(topic)
            }}
          />
        ))}
      </view>
      {feeds.groups.map(({ topic, feeds: list }) => (
        <view key={topic} className="flex flex-col">
          <text className="font-head text-ink text-xl leading-head">{t(topic)}</text>
          {list.map(({ url, title, about }) => {
            const isOn = feeds.isOn(url)
            return (
              <Tap
                key={url}
                chosen={isOn}
                onTap={() => feeds.toggleFeed(url)}
                className="flex flex-row items-center gap-3.5 border-line border-b py-2.5"
              >
                <view
                  className={cx(
                    'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded border',
                    isOn ? 'border-accent bg-accent' : 'border-edge',
                  )}
                >
                  {isOn ? <Icon icon={Check} color="onAccent" size={16} /> : null}
                </view>
                <view className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <text className="text-base text-ink leading-snug">{title}</text>
                  <text className="text-muted text-sm leading-snug" text-maxline="2">
                    {about}
                  </text>
                </view>
              </Tap>
            )
          })}
        </view>
      ))}
      <view className="flex flex-col gap-3 border-line border-t pt-6">
        <text className="font-head text-ink text-xl leading-head">
          {t('Or add a website you already know')}
        </text>
        <Field
          value={website.text}
          onChange={website.setText}
          onDone={(url) => void website.find(url)}
          done="go"
          placeholder={t('Website or r/community')}
          problem={website.problem}
        />
        {website.text.trim() ? (
          <Button icon={Plus} busy={website.busy} onTap={() => void website.find()}>
            {t('Add')}
          </Button>
        ) : null}
        {website.found?.map((feed, index) => (
          <Tap
            key={feed.url}
            id={`found-${index}`}
            onTap={() => void website.add(feed)}
            className="flex flex-row items-center gap-3 rounded-ui border border-edge px-4 py-3"
          >
            <view className="flex min-w-0 flex-1 flex-col gap-0.5">
              <text className="text-base text-ink leading-snug">{feed.title}</text>
              <text className="text-muted text-sm" text-maxline="1">
                {foundAbout(feed)}
              </text>
            </view>
            <Icon icon={Plus} color="accent" />
          </Tap>
        ))}
        {already.slice(0, 30).map((name) => (
          <view key={name} className="flex flex-row items-center gap-2">
            <Icon icon={Check} color="accent" size={16} />
            <text className="min-w-0 flex-1 text-base text-ink">{name}</text>
          </view>
        ))}
        <Tap onTap={() => void opml.load()} className="py-2">
          <text className="text-base text-muted leading-normal">
            {`${t('Coming from another reader?')} `}
            <text className="text-accent">{t('Import your feeds')}</text>
          </text>
        </Tap>
      </view>
    </Step>
  )
}
