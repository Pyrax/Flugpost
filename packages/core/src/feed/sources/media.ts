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
    // Without this cookie people in Europe get a question about cookies instead of the page.
    headers: { Cookie: 'SOCS=CAI' },
    // A channel also names others that it recommends, so its own id is looked for in the whole page first.
    inside: [
      /^(?:.*?"externalId":"|.*?"channelId":")(UC[\w-]{22})"/s,
      'https://www.youtube.com/feeds/videos.xml?channel_id=$1',
    ],
    rules: [
      [/[?&]list=((?:PL|UU|OL)[\w-]+)/, 'https://www.youtube.com/feeds/videos.xml?playlist_id=$1'],
      [
        /^(?:.*\/channel\/)?(UC[\w-]{22})/,
        'https://www.youtube.com/feeds/videos.xml?channel_id=$1',
      ],
      [
        /(?:youtu\.be\/|\/(?:shorts|live|embed)\/|\/watch\?(?:.*&)?v=)([\w-]{11})(?![\w-])/,
        'https://www.youtube.com/watch?v=$1',
      ],
      [/youtube\.com\/((?:c|user)\/[^/?#]+)/, 'https://www.youtube.com/$1'],
      // Everything after @ is a name. Without it, these words are pages of YouTube.
      [
        /^(?:.*youtube\.com\/)?(?:@|(?!(?:watch|shorts|live|embed|playlist|clip|post|hashtag|results|feeds?|(?:[\w-]+\.)*youtu(?:be\.com|\.be))(?:[/?#]|$)))([^\s@/?#:]+)(?:\/\w*)?(?:[?#].*)?$/i,
        'https://www.youtube.com/@$1',
      ],
    ],
    note: 'Of a playlist, YouTube only gives out the first 15 videos. New ones at the end of a longer playlist do not arrive. Follow the channel instead.',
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
    label: 'Name in the address, or link',
    example: 'nkistudio',
    host: /^vimeo\.com$/,
    rules: [
      [/channels\/([\w-]+)/, 'https://vimeo.com/channels/$1/videos/rss'],
      [
        /^(?:(?:https?:\/\/)?(?:www\.)?vimeo\.com\/)?@?([\w-]+)(?:[/?#].*)?$/i,
        'https://vimeo.com/$1/videos/rss',
      ],
    ],
    note: 'Vimeo has given up its feeds, so they may stop at any time. Its channels are closed in the EU and the UK.',
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    group: 'Video and audio',
    about: 'New tracks of an artist',
    label: 'Name in the address, or link',
    example: 'nasa',
    // Short links to share start with on. and lead to the page of the artist or the track.
    host: /^(?:(?:m|on)\.)?soundcloud\.com$/,
    rules: [
      [
        /^(?:(?:https?:\/\/)?(?:(?:www|m)\.)?soundcloud\.com\/)?@?([\w-]+)(?:[/?#].*)?$/i,
        'https://soundcloud.com/$1',
      ],
    ],
    note: 'Artists choose which tracks are in their feed. For some artists it is empty.',
    inside: [
      /soundcloud:users:(\d+)/,
      'https://feeds.soundcloud.com/users/soundcloud:users:$1/sounds.rss',
    ],
  },
]
