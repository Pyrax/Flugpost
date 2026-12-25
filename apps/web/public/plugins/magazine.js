const { html } = flugpost
const plain = (text) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
let view = 'bookmarks'

/** One HTML file with a table of contents. Amazon and most e-readers take it as it is. */
async function build(ids, title) {
  const articles = await flugpost.all(ids, async (id) => {
    const article = await flugpost.call('articles.get', { id })
    // Many feeds send only the first lines. The rest comes from the website, if it lets us.
    if (article.full || article.words >= 120 || !article.url) return article
    return flugpost.call('articles.loadFull', { id }).catch(() => article)
  })
  const contents = articles
    .map((article, index) => `<li><a href="#a${index}">${plain(article.title)}</a></li>`)
    .join('')
  const texts = articles
    .map(
      (article, index) => `<article id="a${index}"><h1>${plain(article.title)}</h1>
<p><small>${plain([article.feedTitle, article.author, new Date(article.publishedAt).toLocaleDateString(flugpost.locale)].filter(Boolean).join(', '))}</small></p>
${article.content}</article>`,
    )
    .join('\n')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${plain(title)}</title>
<style>body{font:1.05em/1.6 Georgia,serif;max-width:40em;margin:2em auto;padding:0 1em}article{break-before:page}img{max-width:100%;height:auto}h1{line-height:1.2}</style>
</head><body><h1>${plain(title)}</h1><ol>${contents}</ol>
${texts}</body></html>`
}

async function show() {
  const { articles } = await flugpost.call('articles.list', { view, limit: 60 })
  const main = flugpost.show(html`
    <style>
      label { display: flex; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--line); cursor: pointer; }
      input { width: 18px; height: 18px; margin-top: 3px; accent-color: var(--accent); }
      form > button { margin-top: 20px; }
    </style>
    <h1>Magazine</h1>
    <div class="muted">One file for an e-reader. For a Kindle, send it to your Kindle address or use “Send to Kindle”.</div>
    <nav>
      <button data-view="bookmarks" aria-pressed="${view === 'bookmarks'}">Bookmarks</button>
      <button data-view="unread" aria-pressed="${view === 'unread'}">Unread</button>
    </nav>
    ${
      articles.length > 0
        ? html`<form>
            ${articles.map(
              ({ id, title, words }, index) => html`<label>
                <input type="checkbox" value="${id}" ${index < 20 && html`checked`} />
                <span>${title} <span class="muted">${words < 120 ? '' : `${Math.max(1, Math.round(words / 220))} min`}</span></span>
              </label>`,
            )}
            <button>Make the file</button>
          </form>`
        : html`<p>Nothing here yet.</p>`
    }
  `)
  main.onclick = ({ target }) => {
    const button = target.closest('[data-view]')
    if (!button) return
    view = button.dataset.view
    void show()
  }
  main.onsubmit = async (event) => {
    event.preventDefault()
    const ids = [...main.querySelectorAll('input:checked')].map(({ value }) => value)
    if (ids.length === 0) return flugpost.toast('Choose at least one article.')
    const title = `Flugpost, ${new Date().toLocaleDateString(flugpost.locale)}`
    flugpost.save(`${title.replace(/[/,.\s]+/g, ' ')}.html`, await build(ids, title))
  }
}

flugpost.on('page', show)
