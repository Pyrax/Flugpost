const { html } = flugpost
const get = async (url) => {
  try {
    const answer = await flugpost.fetch(url)
    return answer.ok ? answer.json() : undefined
  } catch {
    // A site that does not answer has nothing to show.
  }
}

/** The same page, no matter how it was shared. */
const same = (link) => {
  try {
    const { hostname, pathname } = new URL(link)
    return hostname.replace(/^www\./, '') + pathname.replace(/\/$/, '')
  } catch {}
}

async function find(url) {
  const { origin, pathname } = new URL(url)
  const address = encodeURIComponent(origin + pathname)
  const bare = encodeURIComponent(same(url))
  const [news, lemmy, lobsters] = await Promise.all([
    get(
      `https://hn.algolia.com/api/v1/search?tags=story&restrictSearchableAttributes=url&hitsPerPage=20&query=${bare}`,
    ),
    get(`https://lemmy.world/api/v3/search?type_=Url&sort=TopAll&limit=10&q=${address}`),
    get(`https://lobste.rs/stories/url/all.json?url=${address}`),
  ])
  return [
    ...(news?.hits ?? [])
      .filter((hit) => same(hit.url) === same(url))
      .map((hit) => ({
        where: 'Hacker News',
        title: hit.title,
        url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
        comments: hit.num_comments ?? 0,
      })),
    ...(lemmy?.posts ?? []).map(({ post, community, counts }) => ({
      where: community.title,
      title: post.name,
      url: post.ap_id,
      comments: counts.comments,
    })),
    ...(Array.isArray(lobsters) ? lobsters : []).map((story) => ({
      where: 'Lobsters',
      title: story.title,
      url: story.comments_url ?? story.short_id_url,
      comments: story.comment_count ?? 0,
    })),
  ]
    .sort((a, b) => b.comments - a.comments)
    .slice(0, 6)
}

flugpost.on('articlePanel', async ({ article }) => {
  if (!article.url) return
  const found = await find(article.url)
  if (found.length === 0) return
  flugpost.show(html`<h2>Discussions</h2>
    ${found.map(
      ({ where, title, url, comments }) => html`<div class="row">
        <div><a href="${url}">${where}</a><div class="muted">${title}</div></div>
        <span class="muted">${comments === 1 ? '1 comment' : `${comments} comments`}</span>
      </div>`,
    )}`)
})
