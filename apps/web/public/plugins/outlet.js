// Wikidata knows most newspapers, broadcasters and magazines. The website decides which entry is the right one.
const { html } = flugpost
const api = 'https://www.wikidata.org/w/api.php?format=json&'
const site = (url) => {
  try {
    return new URL(url).hostname.replace(/^(www|m|amp|feeds?|rss|blog)\./, '')
  } catch {}
}
const ask = async (query) => {
  const answer = await flugpost.fetch(api + new URLSearchParams(query))
  return answer.ok ? answer.json() : {}
}
const values = (entity, property) =>
  (entity.claims?.[property] ?? [])
    // An owner of the past has an end date.
    .filter(({ rank, qualifiers }) => rank !== 'deprecated' && !qualifiers?.P582)
    .flatMap(({ mainsnak }) => mainsnak.datavalue?.value ?? [])

async function find(name, host, language) {
  const names = [...new Set([name, name.split(/\s[-–|:]\s/)[0], host])].filter(Boolean)
  for (const search of names) {
    const { search: found = [] } = await ask({
      action: 'wbsearchentities',
      ...{ search, language, uselang: language, type: 'item', limit: '10' },
    })
    if (found.length === 0) continue
    const { entities = {} } = await ask({
      action: 'wbgetentities',
      ids: found.map(({ id }) => id).join('|'),
      props: 'claims|labels|descriptions|sitelinks',
      languages: `${language}|en`,
      sitefilter: `${language}wiki|enwiki`,
    })
    const right = found
      .map(({ id }) => entities[id])
      .find(
        (entity) =>
          entity &&
          values(entity, 'P856').some((address) => {
            const own = site(address)
            return own && (host === own || host.endsWith(`.${own}`))
          }),
      )
    if (right) return right
  }
}

const label = (entity, language) =>
  (entity?.labels?.[language] ?? entity?.labels?.en ?? entity?.labels?.mul)?.value

/** What Wikidata knows about an outlet. */
async function look(article, host, language) {
  const entity = await find(article.feedTitle, host, language)
  if (!entity) return { at: Date.now() }
  const linked = {
    'Owned by': values(entity, 'P127'),
    Publisher: values(entity, 'P123'),
    Based: [...values(entity, 'P159'), ...values(entity, 'P17'), ...values(entity, 'P495')],
    'Political position': values(entity, 'P1387'),
  }
  const ids = Object.values(linked).flatMap((list) => list.slice(0, 3).map(({ id }) => id))
  const { entities = {} } = ids.length
    ? await ask({
        action: 'wbgetentities',
        ids: [...new Set(ids)].slice(0, 50).join('|'),
        props: 'labels',
        languages: `${language}|en|mul`,
      })
    : {}
  const year = values(entity, 'P571')[0]?.time?.slice(1, 5)
  const [wiki] = Object.values(entity.sitelinks ?? {})
  return {
    at: Date.now(),
    name: label(entity, language),
    about: (entity.descriptions?.[language] ?? entity.descriptions?.en)?.value,
    rows: [
      ...Object.entries(linked).map(([name, list]) => [
        name,
        [...new Set(list.slice(0, 3).map(({ id }) => label(entities[id], language)))]
          .filter(Boolean)
          .join(', '),
      ]),
      ['Since', year],
    ].filter(([, text]) => text),
    url: wiki
      ? `https://${wiki.site.replace(/wiki$/, '')}.wikipedia.org/wiki/${encodeURIComponent(wiki.title.replaceAll(' ', '_'))}`
      : `https://www.wikidata.org/wiki/${entity.id}`,
  }
}

flugpost.on('articlePanel', async ({ article }) => {
  const host = site(article.url)
  if (!host) return
  const language = /^[a-z]{2}/.exec(article.lang ?? '')?.[0] ?? 'en'
  // The same outlet comes again and again, so what was found stays here for a month.
  const kept = flugpost.kept ?? {}
  let facts = kept[host]
  if (!facts || facts.at < Date.now() - 30 * 86_400_000) {
    try {
      facts = await look(article, host, language)
    } catch {
      return flugpost.show(html`<p class="muted">Wikidata does not answer right now.</p>`)
    }
    const recent = Object.entries({ ...kept, [host]: facts }).slice(-300)
    await flugpost.keep(Object.fromEntries(recent))
  }
  if (!facts.name) return
  flugpost.show(html`<style>
      dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 20px; margin: 10px 0 0; }
      dt { color: var(--muted); }
      dd { margin: 0; }
    </style>
    <h2>Who writes this</h2>
    <a href="${facts.url}"><strong>${facts.name}</strong></a>
    <span class="muted">${facts.about}</span>
    <dl>${facts.rows.map(([name, text]) => html`<dt>${name}</dt><dd>${text}</dd>`)}</dl>
    <p class="muted" style="margin: 10px 0 0">From Wikidata</p>`)
})
