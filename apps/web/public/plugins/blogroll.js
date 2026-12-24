const { html } = flugpost
const plain = (text) => String(text).replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
/** Feeds for one person alone have a key in their address. Whoever gets the address can read them. */
const isPrivate = ({ url }) =>
  /[?&][\w-]*(key|token|auth|secret|user|sid)[\w-]*=|[\w-]{24,}(?=[/?&.]|$)|\/\/[^/]*@/i.test(
    url,
  ) && !/channel_id=|playlist_id=/.test(url)
const { feeds, folders } = await flugpost.call('feeds.list')
const groups = [
  ...folders.map(({ id, name }) => [name, feeds.filter(({ folderId }) => folderId === id)]),
  ['Others', feeds.filter(({ folderId }) => !folderId)],
].filter(([, list]) => list.length > 0)

const formats = {
  html: (chosen) =>
    chosen
      .map(
        ([name, list]) => `<h2>${plain(name)}</h2>
<ul>
${list.map(({ title, siteUrl, url }) => `  <li><a href="${plain(siteUrl ?? url)}">${plain(title)}</a> (<a href="${plain(url)}">feed</a>)</li>`).join('\n')}
</ul>`,
      )
      .join('\n'),
  markdown: (chosen) =>
    chosen
      .map(
        ([name, list]) =>
          `## ${name}\n\n${list.map(({ title, siteUrl, url }) => `- [${title.replace(/[[\]]/g, '\\$&')}](${siteUrl ?? url}) ([feed](${url}))`).join('\n')}`,
      )
      .join('\n\n'),
  opml: (chosen) => `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Blogroll</title></head>
  <body>
${chosen
  .map(
    ([name, list]) => `    <outline text="${plain(name)}">
${list.map(({ title, siteUrl, url }) => `      <outline type="rss" text="${plain(title)}" xmlUrl="${plain(url)}"${siteUrl ? ` htmlUrl="${plain(siteUrl)}"` : ''}/>`).join('\n')}
    </outline>`,
  )
  .join('\n')}
  </body>
</opml>
`,
}

flugpost.on('page', () => {
  const main = flugpost.show(html`
    <style>
      label { display: flex; gap: 12px; align-items: center; min-height: 40px; cursor: pointer; }
      input { width: 18px; height: 18px; accent-color: var(--accent); }
    </style>
    <h1>Blogroll</h1>
    <div class="muted">Untick what you want to keep to yourself.</div>
    <nav>
      <button data-do="html">Copy HTML</button>
      <button data-do="markdown">Copy Markdown</button>
      <button data-do="opml">Save OPML</button>
    </nav>
    ${groups.map(
      ([name, list]) => html`<h2>${name}</h2>
        ${list.map(
          (feed) => html`<label>
            <input type="checkbox" value="${feed.id}" ${!isPrivate(feed) && html`checked`} />
            <span>${feed.title}${isPrivate(feed) && html` <span class="muted">may be meant for you alone</span>`}</span>
          </label>`,
        )}`,
    )}
    ${groups.length === 0 && html`<p>You follow nothing yet.</p>`}
  `)
  main.onclick = ({ target }) => {
    const format = target.closest('[data-do]')?.dataset.do
    if (!format) return
    const ids = new Set([...main.querySelectorAll('input:checked')].map(({ value }) => value))
    const chosen = groups
      .map(([name, list]) => [name, list.filter(({ id }) => ids.has(id))])
      .filter(([, list]) => list.length > 0)
    if (chosen.length === 0) return flugpost.toast('Tick at least one feed.')
    const text = formats[format](chosen)
    if (format === 'opml') flugpost.save('blogroll.opml', text)
    else flugpost.copy(text)
  }
})
