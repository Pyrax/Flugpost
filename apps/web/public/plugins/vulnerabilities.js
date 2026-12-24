// EPSS is the chance of an attack within 30 days, from FIRST. The list of known attacks comes from CISA.
const { html } = flugpost
const pattern = /CVE-\d{4}-\d{4,7}/gi
const find = (text) => [...new Set((text.match(pattern) ?? []).map((id) => id.toUpperCase()))]

async function load(url) {
  try {
    const answer = await flugpost.fetch(url)
    return answer.ok ? answer.json() : undefined
  } catch {
    // One source that is down must not hide the others.
  }
}

/** FIRST answers for a hundred numbers at a time. */
async function chances(ids) {
  const parts = []
  for (let start = 0; start < ids.length; start += 100) parts.push(ids.slice(start, start + 100))
  const answers = await flugpost.all(parts, (part) =>
    load(`https://api.first.org/data/v1/epss?limit=100&cve=${part.join(',')}`),
  )
  return answers.length > 0 ? answers.flatMap(({ data }) => data) : undefined
}

async function rate(ids) {
  if (ids.length === 0) return { rated: [] }
  const found = new Map(ids.map((id) => [id, { id, chance: undefined, attacked: undefined }]))
  const [scores, attacks] = await Promise.all([
    chances(ids),
    load('https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json'),
  ])
  for (const { cve, epss } of scores ?? []) if (found.has(cve)) found.get(cve).chance = Number(epss)
  for (const entry of attacks?.vulnerabilities ?? [])
    if (found.has(entry.cveID)) found.get(entry.cveID).attacked = entry
  return {
    rated: [...found.values()].sort(
      (a, b) => Boolean(b.attacked) - Boolean(a.attacked) || (b.chance ?? 0) - (a.chance ?? 0),
    ),
    // No answer is not the same as no attack.
    missing: html`${!attacks && html`<p class="muted">CISA does not answer right now, so known attacks may be missing here.</p>`}
      ${!scores && html`<p class="muted">FIRST does not answer right now, so there are no estimates.</p>`}`,
  }
}

const percent = (chance) =>
  chance === undefined
    ? 'No estimate'
    : `${chance < 0.01 ? 'Below 1' : Math.round(chance * 100)}% chance of an attack in 30 days`

const line = ({ id, chance, attacked }, more) => html`<div class="row">
  <div>
    <a href="https://www.cve.org/CVERecord?id=${id}"><strong>${id}</strong></a>
    ${attacked && html`<strong class="attacked">Known attacks</strong>`}
    <div class="muted">${attacked ? `${attacked.vendorProject} ${attacked.product}: ${attacked.vulnerabilityName}` : percent(chance)}</div>
    ${more}
  </div>
</div>`

const style = html`<style>
  .attacked { margin-inline-start: 8px; padding: 1px 7px; border-radius: 3px; background: var(--alert-fill); color: var(--on-alert-fill); font-size: 14px; }
  .row:last-child { border-bottom: 0; }
</style>`

/** What the vulnerability is about, from the record itself. */
async function describe(id) {
  const record = await load(`https://cveawg.mitre.org/api/cve/${id}`)
  const parts = record?.containers
  const scores = [parts?.cna, ...(parts?.adp ?? [])].flatMap((part) => part?.metrics ?? [])
  const score = scores
    .map((entry) => entry.cvssV4_0 ?? entry.cvssV3_1 ?? entry.cvssV3_0)
    .find(Boolean)
  const text = parts?.cna?.descriptions?.find(({ lang }) => lang.startsWith('en'))?.value
  return {
    score: score && `Severity ${score.baseScore} of 10`,
    text: text && (text.length > 240 ? `${text.slice(0, 240).replace(/\s+\S*$/, '')} …` : text),
  }
}

flugpost.on('articlePanel', async ({ article }) => {
  const ids = find(`${article.title} ${article.text}`).slice(0, 8)
  if (ids.length === 0) return
  const [{ rated, missing }, about] = await Promise.all([
    rate(ids),
    Promise.all(ids.slice(0, 4).map(async (id) => [id, await describe(id)])).then(
      (entries) => new Map(entries),
    ),
  ])
  flugpost.show(html`${style}<h2>Vulnerabilities in this article</h2>
    ${missing}
    ${rated.map((entry) => {
      const { score, text } = about.get(entry.id) ?? {}
      return line(
        entry,
        html`${score && html`<div>${score}</div>`}${text && html`<div>${text}</div>`}`,
      )
    })}`)
})

flugpost.on('page', async () => {
  flugpost.show(html`<h1>Vulnerabilities</h1><p class="muted">Looking them up …</p>`)
  const { articles } = await flugpost.articles({
    query: 'CVE',
    since: Date.now() - 30 * 86_400_000,
  })
  const inArticles = new Map()
  const collect = (article, text) => {
    const ids = find(text)
    for (const id of ids) inArticles.set(id, [...(inArticles.get(id) ?? []), article])
    return ids.length > 0
  }
  // The numbers are often in the text only, and lists come without it.
  const unclear = articles.filter(
    (article) => !collect(article, `${article.title} ${article.excerpt}`),
  )
  await flugpost.all(unclear.slice(0, 300), async (article) => {
    const { content } = await flugpost.call('articles.get', { id: article.id })
    collect(article, content)
  })
  const { rated, missing } = await rate([...inArticles.keys()].slice(0, 500))
  const attacked = rated.filter((entry) => entry.attacked).length
  flugpost.show(html`${style}<h1>Vulnerabilities</h1>
    <p class="muted">
      ${
        rated.length > 0
          ? `${rated.length} in your articles of the last 30 days${attacked > 0 ? `, ${attacked} already used in attacks` : ''}`
          : 'Your articles of the last 30 days name no CVE number. The topic “Threat intelligence” under Discover has feeds that do.'
      }
    </p>
    ${missing}
    ${rated.map((entry) =>
      line(
        entry,
        inArticles
          .get(entry.id)
          .slice(0, 3)
          .map(({ id, title }) => html`<div><a data-article="${id}">${title}</a></div>`),
      ),
    )}`)
})
