import { encode, type FeedSource, json } from './types.ts'

/** Video and audio. */
export const media: FeedSource[] = [
  {
    id: 'youtube',
    name: 'YouTube',
    isPopular: true,
    group: 'Video and audio',
    about: 'New videos of a channel or a playlist, without an account',
    label: 'Channel or link',
    example: '@veritasium',
    host: /(^|\.)youtube\.com$|^youtu\.be$/,
    inside: [
      /"(?:externalId|channelId)":"(UC[\w-]{22})"/,
      'https://www.youtube.com/feeds/videos.xml?channel_id=$1',
    ],
    rules: [
      [/[?&]list=((?:PL|UU|OL)[\w-]+)/, 'https://www.youtube.com/feeds/videos.xml?playlist_id=$1'],
      [
        /^(?:.*\/channel\/)?(UC[\w-]{22})/,
        'https://www.youtube.com/feeds/videos.xml?channel_id=$1',
      ],
      [/youtube\.com\/((?:c|user)\/[^/?#]+)/, 'https://www.youtube.com/$1'],
      [
        /^(?:.*youtube\.com\/)?@?(?!watch|shorts|feed|results|live)([\w.-]+)(?:\/\w*)?(?:[?#].*)?$/,
        'https://www.youtube.com/@$1',
      ],
    ],
  },
  {
    id: 'podcast',
    name: 'Podcasts',
    isPopular: true,
    group: 'Video and audio',
    about: 'Find a podcast by its name and listen right here',
    label: 'Name of the podcast, or a link from Apple Podcasts',
    example: 'Darknet Diaries',
    host: /^podcasts\.apple\.com$/,
    async search(text, http) {
      const id = /\/id(\d+)/.exec(text)?.[1]
      const { results } = await json<{
        results: { feedUrl?: string; collectionName?: string; artistName?: string }[]
      }>(
        http,
        id
          ? `https://itunes.apple.com/lookup?entity=podcast&id=${id}`
          : `https://itunes.apple.com/search?media=podcast&limit=8&term=${encode(text)}`,
      )
      return results.flatMap(({ feedUrl, collectionName, artistName }) =>
        feedUrl ? [{ url: feedUrl, title: collectionName ?? feedUrl, about: artistName }] : [],
      )
    },
  },
  {
    id: 'vimeo',
    name: 'Vimeo',
    group: 'Video and audio',
    about: 'New videos of a person or a channel',
    label: 'Name or link',
    example: 'vimeo.com/channels/staffpicks',
    host: /^vimeo\.com$/,
    rules: [
      [/channels\/([\w-]+)/, 'https://vimeo.com/channels/$1/videos/rss'],
      [/^(?:.*vimeo\.com\/)?([\w-]+)/, 'https://vimeo.com/$1/videos/rss'],
    ],
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    group: 'Video and audio',
    about: 'New tracks of an artist',
    label: 'Name or link',
    example: 'nasa',
    host: /^soundcloud\.com$/,
    rules: [[/^(?:.*soundcloud\.com\/)?@?([\w-]+)/, 'https://soundcloud.com/$1']],
    inside: [
      /soundcloud:users:(\d+)/,
      'https://feeds.soundcloud.com/users/soundcloud:users:$1/sounds.rss',
    ],
  },
]
