const { html, settings } = flugpost

/** Names of two or more words, the most frequent first. Single words are too often no names. */
function names(text) {
  const word = String.raw`\p{Lu}[\p{L}\p{N}’'-]+`
  const found = new Map()
  const pattern = new RegExp(
    String.raw`(?<![.!?:]\s|^|\n)${word}(?: (?:of|the|de|la|von|van|der|and) ${word}| ${word}){1,3}`,
    'gu',
  )
  for (const [name] of text.matchAll(pattern)) found.set(name, (found.get(name) ?? 0) + 1)
  return [...found]
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name.replace(/[’']s$/, ''))
    .slice(0, Number(settings.count) * 2)
}

async function explain(name, language) {
  const host = `https://${language}.wikipedia.org`
  try {
    const answer = await flugpost.fetch(
      `${host}/api/rest_v1/page/summary/${encodeURIComponent(name.replaceAll(' ', '_'))}?redirect=true`,
    )
    const page = answer.ok ? answer.json() : undefined
    // A list of things with the same name explains nothing.
    if (page?.type !== 'standard') return
    return { title: page.title, text: page.extract, url: page.content_urls.desktop.page }
  } catch {}
}

flugpost.on('articlePanel', async ({ article }) => {
  const language = /^[a-z]{2}/.exec(article.lang ?? '')?.[0] ?? 'en'
  const found = names(article.text)
  const pages = (await Promise.all(found.map((name) => explain(name, language)))).filter(Boolean)
  const shown = [...new Map(pages.map((page) => [page.url, page])).values()].slice(
    0,
    Number(settings.count),
  )
  const { articles } = found[0]
    ? await flugpost.call('articles.list', { query: `"${found[0]}"`, limit: 6 })
    : { articles: [] }
  const earlier = articles.filter(({ id }) => id !== article.id).slice(0, 4)
  if (shown.length + earlier.length === 0) return
  const short = (text) =>
    text.length > 220 ? `${text.slice(0, 220).replace(/\s+\S*$/, '')} …` : text
  flugpost.show(html`<h2>Background</h2>
    ${shown.map(
      ({ title, text, url }) =>
        html`<div class="row"><div><a href="${url}"><strong>${title}</strong></a><div>${short(text)}</div></div></div>`,
    )}
    ${
      earlier.length > 0 &&
      html`<h2 style="margin-top: 20px">More about ${found[0]} in your feeds</h2>
        ${earlier.map(
          ({ id, title, publishedAt }) =>
            html`<div class="row"><a data-article="${id}">${title}</a><span class="muted">${new Date(publishedAt).toLocaleDateString(flugpost.locale)}</span></div>`,
        )}`
    }
    ${shown.length > 0 && html`<p class="muted" style="margin: 12px 0 0">Texts from Wikipedia, CC BY-SA</p>`}`)
})
