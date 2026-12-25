const { html, settings } = flugpost
const pages = new Set(
  `about apps blog collections contact customer-stories enterprise events explore features issues login marketplace
  notifications orgs pricing pulls search security settings site sponsors topics trending users`.split(
    /\s+/,
  ),
)

function find({ url, markdown }) {
  const text = `${url ?? ''} ${markdown}`
  const found = [...text.matchAll(/https?:\/\/github\.com\/([\w-]+)\/([\w.-]+)/g)]
    .filter(([, owner]) => !pages.has(owner))
    .map(([, owner, name]) => `${owner}/${name.replace(/\.git$|\.+$/, '')}`)
  return [...new Map(found.map((name) => [name.toLowerCase(), name])).values()].slice(0, 5)
}

const short = (number) =>
  number < 1000 ? String(number) : `${(number / 1000).toFixed(number < 10_000 ? 1 : 0)}k`

function age(time) {
  const days = Math.floor((Date.now() - Date.parse(time)) / 86_400_000)
  return days < 1
    ? 'changed today'
    : days < 60
      ? `changed ${days} ${days === 1 ? 'day' : 'days'} ago`
      : `last changed ${days < 700 ? `${Math.round(days / 30)} months` : `${Math.round(days / 365)} years`} ago`
}

flugpost.on('articlePanel', async ({ article }) => {
  const answers = await Promise.all(
    find(article).map((name) =>
      flugpost
        .fetch(`https://api.github.com/repos/${name}`, {
          headers: {
            Accept: 'application/vnd.github+json',
            ...(settings.token && { Authorization: `Bearer ${settings.token}` }),
          },
        })
        .catch(() => undefined),
    ),
  )
  const list = answers.filter((answer) => answer?.ok).map((answer) => answer.json())
  if (list.length === 0) return
  flugpost.show(html`<style>.row:last-child { border-bottom: 0; }</style>
    <h2>${list.length === 1 ? 'The project behind this' : 'Projects in this article'}</h2>
    ${list.map(
      (repo) => html`<div class="row"><div>
        <a href="${repo.html_url}"><strong>${repo.full_name}</strong></a>
        <div>${repo.description}</div>
        <div class="muted">${[
          `${short(repo.stargazers_count)} ${repo.stargazers_count === 1 ? 'star' : 'stars'}`,
          repo.language,
          repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION'
            ? repo.license.spdx_id
            : 'no known license',
          repo.archived ? 'no longer maintained' : age(repo.pushed_at),
        ]
          .filter(Boolean)
          .join(', ')}</div>
      </div></div>`,
    )}`)
})
