// Compares names of software with the words of articles. Nothing leaves this place: lists stay in the plugin.
const { html, settings } = flugpost
const day = 86_400_000

/** Names of packages end with words that nobody writes in an article: log4j-core is just Log4j there. */
const endings = new Set(
  `api bom cli client common commons core dev impl java js jvm lib libs main parent plugin runtime sdk server starter
  types util utils web`.split(/\s+/),
)
/** Packages with these names exist, but in an article the word almost always means something else. */
const everyday = new Set(
  `accept async base body bytes camel chalk check chain click cluster color colors commander concat config connect
  cookie core crypto data date debug delegates depth docs engine errors events express fast flash flow fresh futures
  glob graph green guard http image images immer inherits iterator json jump kind language lint link locks log
  markdown mask mime model moment ms native next node once open opener option options parser path paths patterns pause
  platform pool print process progress promise proxy pump query queue random range raw react redirect registry request
  requests resolve retry rich router safe schedule schema scope select send serve session set signal six slash slice
  source split stable stack state statuses stream string style table task template term test text through time token
  tools tree tslib type universal unique update uri url uuid values vary vault version void watch which window words
  wheel worker wrap wrappers yaml zone`.split(/\s+/),
)
const technical =
  /CVE-\d|vulnerab|exploit|backdoor|malware|malicious|zero[- ]day|patch|update|release|version|package|librar|open[- ]source|maintainer|framework|schwachstelle|sicherheitslücke|lücke|angriff/i
const urgent =
  /CVE-\d|vulnerab|exploit|backdoor|malicious|compromised|supply[- ]chain|zero[- ]day|schwachstelle|sicherheitslücke/i

const wordsOf = (text) =>
  text.toLowerCase().match(/[\p{L}\p{N}]+(?:[.+#][\p{L}\p{N}]+)*(?:\+\+|#)?/gu) ?? []

/** The way an article may write a name: all its words, or fewer if the rest says little. */
function key(name) {
  const words = wordsOf(name.replace(/^@[^/]+\//, '').replace(/^.*[:/]/, ''))
  while (words.length > 1 && endings.has(words.at(-1))) words.pop()
  return words.join(' ')
}

/** Everything that is watched, by the way it is written: { name, versions, places } */
function watched() {
  const list = new Map()
  const add = (name, version, place) => {
    const id = key(name)
    if (id.length < 3 || (!place && id.length < 2)) return
    const entry = list.get(id) ?? {
      name: id,
      title: place ? id : name,
      names: [],
      versions: [],
      places: [],
    }
    for (const [field, value] of [
      ['names', name],
      ['versions', version],
      ['places', place],
    ])
      if (value && entry[field].length < 6 && !entry[field].includes(value))
        entry[field].push(value)
    // What a person typed counts always, even if it is an everyday word.
    entry.typed ||= !place
    list.set(id, entry)
  }
  for (const line of (flugpost.kept?.typed ?? '').split('\n')) {
    const [, name, version] = /^\s*(.+?)(?:[\s:@]+v?(\d[\w.-]*))?\s*$/.exec(line) ?? []
    if (name) add(name, version)
  }
  for (const [name, version, place] of flugpost.kept?.parts ?? []) add(name, version, place)
  const hidden = new Set(flugpost.kept?.hidden)
  return new Map(
    [...list].filter(([id, { typed }]) => !hidden.has(id) && (typed || !everyday.has(id))),
  )
}

/** Looks up every word, and every two and three words in a row. That is quick with any number of names. */
function matches(list, text) {
  const words = wordsOf(text)
  const found = new Set()
  for (let index = 0; index < words.length; index++)
    for (let length = 1; length <= 3; length++) {
      const entry = list.get(words.slice(index, index + length).join(' '))
      if (entry) found.add(entry)
    }
  const all = [...found]
  // "Spring" says nothing new when "Spring Boot" is there as well.
  return all.filter(
    ({ name }) =>
      !all.some((other) => other.name !== name && ` ${other.name} `.includes(` ${name} `)),
  )
}

const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`
const isAbout = (text) => technical.test(text)

/** Names, versions and the place they are used in, from CycloneDX, SPDX or a package.json. */
function readFile(text, fileName) {
  const data = JSON.parse(text)
  const place = data.metadata?.component?.name ?? data.name ?? fileName.replace(/\.[^.]+$/, '')
  const parts = []
  const collect = (components) => {
    for (const { group, name, version, components: inner } of components) {
      if (name)
        parts.push([group && !name.includes('/') ? `${group}/${name}` : name, version, place])
      if (inner) collect(inner)
    }
  }
  if (data.components) collect(data.components)
  for (const { name, versionInfo } of data.packages?.map ? data.packages : [])
    parts.push([name, versionInfo, place])
  for (const group of ['dependencies', 'devDependencies'])
    for (const [name, version] of Object.entries(data[group] ?? {}))
      if (typeof version === 'string') parts.push([name, version.replace(/^[^\d]+/, ''), place])
  if (parts.length === 0)
    throw new Error(
      'This file names no software. Use CycloneDX or SPDX as JSON, or a package.json.',
    )
  return parts
}

async function readServer(progress) {
  const base = String(settings.address).trim().replace(/\/+$/, '')
  const address = /^https?:\/\//.test(base) ? base : `https://${base}`
  const pages = async (path) => {
    const all = []
    for (let page = 1; page <= 50; page++) {
      const answer = await flugpost.fetch(
        `${address}/api/v1/${path}pageNumber=${page}&pageSize=100`,
        {
          headers: { 'X-Api-Key': settings.key, Accept: 'application/json' },
        },
      )
      if (answer.status === 401 || answer.status === 403)
        throw new Error('Dependency-Track does not accept this key.')
      if (!answer.ok) throw new Error(`Dependency-Track answered with an error (${answer.status}).`)
      const list = answer.json()
      all.push(...list)
      if (list.length < 100) break
    }
    return all
  }
  const projects = await pages('project?excludeInactive=true&')
  const parts = []
  for (const [index, { uuid, name }] of projects.entries()) {
    progress(`${index + 1} of ${projects.length} projects`)
    for (const part of await pages(`component/project/${uuid}?`))
      parts.push([part.group ? `${part.group}/${part.name}` : part.name, part.version, name])
  }
  return parts
}

/** The same name in many projects is kept once for each, but not more often. */
const unique = (parts) => [...new Map(parts.map((part) => [part.join('\n'), part])).values()]

const usage = ({ names, versions, places }) =>
  html`${places.length > 0 ? names.slice(0, 2).join(', ') : ''} ${versions.slice(0, 3).join(', ')}${
    places.length > 0 &&
    html` in ${places.slice(0, 3).join(', ')}${places.length > 3 && ' and others'}`
  }`

const style = html`<style>
  .mark { padding: 1px 7px; border-radius: 3px; background: var(--raised); font-size: 14px; font-weight: 600; }
  .mark.urgent { background: var(--alert-fill); color: var(--on-alert-fill); }
  .hide { padding: 4px 8px; font-size: 14px; }
  .panel .row:last-child { border-bottom: 0; }
  form { display: grid; gap: 8px; justify-items: start; margin: 20px 0; }
  form[hidden] { display: none; }
  textarea { box-sizing: border-box; width: 100%; padding: 10px; border: 1px solid var(--line); border-radius: 4px; background: transparent; color: inherit; font: inherit; }
</style>`

async function scan(list) {
  const { articles } = await flugpost.call('articles.list', {
    since: Date.now() - 30 * day,
    limit: 200,
  })
  const hits = []
  await Promise.all(
    articles.map(async (article) => {
      const short = `${article.title}\n${article.excerpt}`
      let text = short
      // The name of the software is often only in the text, but loading every text would take long.
      if (isAbout(short)) {
        const { content } = await flugpost.call('articles.get', { id: article.id })
        text += content.replace(/<[^>]+>/g, ' ')
      }
      if (!isAbout(text)) return
      const found = matches(list, text)
      const inTitle = matches(list, article.title).length > 0
      if (found.length > 0) hits.push({ article, found, inTitle, isUrgent: urgent.test(text) })
    }),
  )
  return hits.sort(
    (a, b) =>
      b.isUrgent - a.isUrgent ||
      b.inTitle - a.inTitle ||
      b.article.publishedAt - a.article.publishedAt,
  )
}

async function page(message = '') {
  const list = watched()
  const hits = list.size > 0 ? await scan(list) : []
  const parts = flugpost.kept?.parts ?? []
  const projects = new Set(parts.map(([, , place]) => place))
  const main = flugpost.show(html`${style}<h1>My software</h1>
    <p class="muted">
      ${
        list.size === 0
          ? 'Add the software you use, and this page shows the news about it.'
          : `${count(list.size, 'name')}${projects.size > 0 ? ` from ${projects.size === 1 ? [...projects][0] : `${projects.size} projects`}` : ''}, ${count(hits.length, 'article')} of the last 30 days`
      }
    </p>
    <nav>
      ${flugpost.kept?.typed ? html`<button data-do="names">Change my list</button>` : ''}
      <button data-do="file">Add an SBOM file</button>
      ${settings.address && settings.key ? html`<button data-do="server">Load from Dependency-Track</button>` : ''}
      ${parts.length > 0 ? html`<button data-do="forget">Remove the loaded names</button>` : ''}
    </nav>
    <input type="file" accept=".json,application/json" hidden />
    <form ${list.size > 0 && html`hidden`}>
      <label for="names">Software you use, one name on each line</label>
      <textarea id="names" rows="6" placeholder="nginx 1.27&#10;Microsoft Exchange">${flugpost.kept?.typed}</textarea>
      <button>Save</button>
    </form>
    <p class="muted" role="status">${message}</p>
    ${
      list.size === 0
        ? html`<p>An SBOM is the list of parts of a program. Many tools write one as CycloneDX or SPDX, for example <a href="https://github.com/anchore/syft">Syft</a>. A package.json works too. For Dependency-Track, enter its address in the settings of this plugin.</p>`
        : hits.length === 0 &&
          html`<p>None of your articles is about it. The topic “Threat intelligence” under Discover has feeds that warn early.</p>`
    }
    ${hits.slice(0, 60).map(
      ({ article, found, isUrgent }) => html`<div class="row">
        <div>
          ${found.slice(0, 4).map(({ title }) => html`<span class="${isUrgent ? 'mark urgent' : 'mark'}">${title}</span> `)}
          <div style="margin: 4px 0"><a data-article="${article.id}"><strong>${article.title}</strong></a></div>
          <div class="muted">${found
            .filter(({ versions, places }) => versions.length + places.length > 0)
            .slice(0, 2)
            .map((entry) => html`<div>You use ${usage(entry)}</div>`)}</div>
        </div>
        ${found.length === 1 && html`<button class="quiet hide" data-hide="${found[0].name}" title="Never show ${found[0].name} again">Not mine</button>`}
      </div>`,
    )}`)

  const field = main.querySelector('input[type="file"]')
  const status = main.querySelector('[role="status"]')
  const add = async (read, label) => {
    try {
      const fresh = await read()
      const places = new Set(fresh.map(([, , place]) => place))
      const kept = parts.filter(([, , place]) => !places.has(place))
      await flugpost.keep({ ...flugpost.kept, parts: unique([...kept, ...fresh]).slice(0, 12_000) })
      await page(`${unique(fresh).length} names loaded from ${label}.`)
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? 'This file is not JSON.' : error.message
    }
  }
  main.onsubmit = async (event) => {
    event.preventDefault()
    await flugpost.keep({ ...flugpost.kept, typed: main.querySelector('textarea').value.trim() })
    await page('Saved.')
  }
  field.onchange = () => {
    const [file] = field.files
    if (file) void add(async () => readFile(await file.text(), file.name), file.name)
  }
  main.onclick = async ({ target }) => {
    const button = target.closest('button')
    if (!button) return
    if (button.dataset.hide) {
      await flugpost.keep({
        ...flugpost.kept,
        hidden: [...(flugpost.kept?.hidden ?? []), button.dataset.hide],
      })
      await page(`“${button.dataset.hide}” is ignored from now on.`)
    }
    if (button.dataset.do === 'file') field.click()
    if (button.dataset.do === 'names') {
      main.querySelector('form').hidden = false
      main.querySelector('textarea').focus()
    }
    if (button.dataset.do === 'forget') {
      await flugpost.keep({ ...flugpost.kept, hidden: [], parts: [] })
      await page()
    }
    if (button.dataset.do === 'server') {
      button.disabled = true
      await add(
        () => readServer((text) => (status.textContent = `Loading, ${text} …`)),
        'Dependency-Track',
      )
      button.disabled = false
    }
  }
}

flugpost.on('page', () => page())

flugpost.on('articlePanel', ({ article }) => {
  const text = `${article.title}\n${article.text}`
  if (!isAbout(text)) return
  const found = matches(watched(), text)
  if (found.length === 0) return
  flugpost.show(html`${style}<h2>You use this software</h2>
    ${found.slice(0, 8).map(
      (entry) => html`<div class="row"><div>
        <strong>${entry.title}</strong> <span class="muted">${usage(entry)}</span>
      </div></div>`,
    )}`)
})

flugpost.on('newArticles', ({ articles }) => {
  const list = watched()
  for (const { title, excerpt } of articles) {
    const [first] = matches(list, `${title}\n${excerpt}`)
    if (first && urgent.test(`${title}\n${excerpt}`)) flugpost.toast(`${first.name}: ${title}`)
  }
})
