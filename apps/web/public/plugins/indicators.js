// Reports write addresses in a way that nobody can click by accident, such as evil[.]com or hxxps://.
// Only what is written like that counts as a domain: everything else would list every site an article mentions.
const { html } = flugpost
const plain = (text) =>
  text
    .replace(/[[({]\s*(?:\.|dot)\s*[\])}]/gi, '.')
    .replace(/[[({]:[\])}]/g, ':')
    .replace(/\bhxxp/gi, 'http')
const unique = (list) => [...new Set(list)]
const isAddress = (text) =>
  text.split('.').every((part) => Number(part) < 256) &&
  !/^(0|10|127|169\.254|192\.168|255)\./.test(text)

function collect(raw) {
  const written = raw.match(/\S*(?:[[({]\s*(?:\.|dot)\s*[\])}]|\bhxxps?:)\S*/gi) ?? []
  const marked = written.map((part) => plain(part).replace(/^[("'<]+|[)"'>,;.]+$/g, ''))
  const hashes = (length) =>
    unique(
      (raw.match(new RegExp(`\\b[a-f0-9]{${length}}\\b`, 'gi')) ?? []).map((hash) =>
        hash.toLowerCase(),
      ),
    )
  const links = marked.filter((part) => /^https?:\/\//i.test(part))
  const hosts = marked.map((part) => part.replace(/^https?:\/\//i, '').replace(/[/:?#].*$/, ''))
  const addresses = [...hosts, ...(plain(raw).match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [])].filter(
    (host) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) && isAddress(host),
  )
  return Object.entries({
    'IP addresses': unique(addresses),
    Domains: unique(
      hosts.filter((host) => /^[\w.-]+\.[a-z]{2,}$/i.test(host)).map((host) => host.toLowerCase()),
    ),
    Links: unique(links),
    'SHA-256': hashes(64),
    'SHA-1': hashes(40),
    MD5: hashes(32),
  }).filter(([, values]) => values.length > 0)
}

flugpost.on('articlePanel', ({ article }) => {
  const groups = collect(article.text)
  const all = groups.flatMap(([, values]) => values)
  // One number alone is more often a version than an address.
  if (all.length < 2) return
  const main = flugpost.show(html`
    <style>
      li { font: 14px/1.6 ui-monospace, monospace; overflow-wrap: anywhere; }
      ul { margin: 0; padding: 0; list-style: none; }
      h3 { margin: 12px 0 2px; font-size: 14px; }
      nav { margin-bottom: 0; }
    </style>
    <h2>${all.length} indicators in this article</h2>
    ${groups.map(
      ([name, values]) => html`<h3>${name}</h3>
        <ul>${values.slice(0, 12).map((value) => html`<li>${value}</li>`)}</ul>
        ${values.length > 12 && html`<div class="muted">and ${values.length - 12} more</div>`}`,
    )}
    <nav><button data-do="copy">Copy all</button><button data-do="save">Save as CSV</button></nav>
  `)
  main.onclick = ({ target }) => {
    const what = target.closest('button')?.dataset.do
    if (what === 'copy') flugpost.copy(all.join('\n'))
    if (what === 'save') {
      const lines = groups.flatMap(([name, values]) =>
        values.map((value) =>
          [name, value, article.url ?? '']
            .map((cell) => `"${cell.replaceAll('"', '""')}"`)
            .join(','),
        ),
      )
      flugpost.save('indicators.csv', ['type,value,source', ...lines].join('\n'))
    }
  }
})
