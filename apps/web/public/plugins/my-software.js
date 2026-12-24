// Compares names of software with the words of articles. Nothing leaves this place: lists stay in the plugin.
const { html, settings } = flugpost
const day = 86_400_000

/** Names of packages end with words that nobody writes in an article: log4j-core is just Log4j there. */
const endings = new Set(
  `api bom cli client common commons core dev impl java js jvm lib libs main parent plugin runtime sdk server starter
  types util utils web`.split(/\s+/),
)
/**
 * Packages with these names exist, but in an article the word almost always means something else.
 * They count when the article makes it clear, as in "React 19", "Next.js" or "the request package".
 */
const everyday = new Set(
  `accept async base body bytes camel chalk check chain click cluster color colors commander concat config connect
  cookie core crypto data date debug delegates depth docs engine errors events express fast flash flow fresh futures
  glob graph green guard http image images immer inherits iterator json jump kind language lint link locks log
  markdown mask mime model moment ms native next node once open opener option options parser path paths patterns pause
  platform pool print process progress promise proxy pump query queue random range raw react redirect registry request
  requests resolve retry rich router safe schedule schema scope select send serve session set signal six slash slice
  source split stable stack state statuses stream string style table task template term test text through time token
  tools tree tslib type universal unique update uri url uuid values vary vault version void watch which window words
  vite wheel worker wrap wrappers yaml zone`.split(/\s+/),
)
/** People, places and things that also gave their name to software. They count in an article about technology. */
const ambiguous = new Set(
  `airflow ant apache arrow atlas avalon backbone bamboo beam black bolt bottle bower cassandra celery chai cobra
  consul curator cypress dagger dart django druid echo elastic ember falcon flask flink flume gin grafana gravity guava
  gulp hibernate hive hugo hudson ignite istio jackson jasmine jenkins jersey jest jetty joi julia kafka karma kibana
  kong lombok lucene lumen mars maven mercury meteor mocha mongo mustache nomad oracle orion parcel pebble phoenix pig
  pillow pino pixel poetry prism puma puppet python quartz rails ruby ruff rust sage salt scala sentry sharp shiro
  sinatra spark sphinx spring storm struts superset swift tapestry tomcat tornado turbo twig velocity viper vulcan
  yarn zephyr`.split(/\s+/),
)
const technical =
  /CVE-\d|vulnerab|exploit|backdoor|malware|malicious|hack|attack|breach|leak|flaw|\bbugs?\b|\bholes?\b|securi|zero[- ]day|patch|update|upgrade|release|version|package|librar|software|server|developer|program|open[- ]source|maintainer|framework|github|schwachstelle|sicherheit|lücke|angriff|angreif|entwickler/i
const makesClear =
  /^(?:\d[\d.]*|v\d[\d.]*|package|packages|library|framework|module|crate|gem|paket|bibliothek)$/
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

/** Everything that is watched, by the way it is written, and the names the person does not want to see. */
function watched() {
  const list = new Map()
  const add = (name, version, place) => {
    const id = key(name)
    if (id.length < (place ? 3 : 1)) return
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
  for (const { parts } of flugpost.kept?.sources ?? [])
    for (const [name, versions, places] of parts)
      for (let index = 0; index < Math.max(versions.length, places.length); index++)
        add(name, versions[index], places[index] ?? places[0])
  const always = new Set(flugpost.kept?.always)
  for (const [id, entry] of list) {
    const isChosen = entry.typed || always.has(id)
    entry.isEveryday = !isChosen && everyday.has(id)
    entry.isAmbiguous = !isChosen && ambiguous.has(id)
  }
  for (const id of flugpost.kept?.hidden ?? []) list.delete(id)
  return list
}

/** Looks up every word, and every two and three words in a row. That is quick with any number of names. */
function matches(list, text) {
  const words = wordsOf(text)
  const found = new Set()
  for (let index = 0; index < words.length; index++) {
    const [, script] = /^(.+)\.js$/.exec(words[index]) ?? []
    if (list.has(script)) found.add(list.get(script))
    for (let length = 1; length <= 3; length++) {
      const entry = list.get(words.slice(index, index + length).join(' '))
      if (entry && (!entry.isEveryday || makesClear.test(words[index + length]))) found.add(entry)
    }
  }
  const all = [...found]
  // "Spring" says nothing new when "Spring Boot" is there as well.
  return all.filter(
    ({ name }) =>
      !all.some((other) => other.name !== name && ` ${other.name} `.includes(` ${name} `)),
  )
}

const count = (number, word, words = `${word}s`) => `${number} ${number === 1 ? word : words}`
const isAbout = (text) => technical.test(text)

/** A clear name counts in every article, because "nothing found" must not be wrong here. */
function softwareIn(list, text) {
  const isTechnical = isAbout(text)
  return matches(list, text).filter(({ isAmbiguous }) => isTechnical || !isAmbiguous)
}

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

/** Each name once, with a few of its versions and places. What a plugin keeps may have a megabyte. */
function shorten(parts) {
  const names = new Map()
  for (const [name, version, place] of parts) {
    const entry = names.get(name) ?? [name, [], []]
    names.set(name, entry)
    if (version && entry[1].length < 4 && !entry[1].includes(version)) entry[1].push(version)
    if (place && entry[2].length < 4 && !entry[2].includes(place)) entry[2].push(place)
  }
  return [...names.values()]
}
const room = 900_000

const usage = ({ names, versions, places }) =>
  html`${places.length > 0 ? names.slice(0, 2).join(', ') : ''} ${versions.slice(0, 3).join(', ')}${
    places.length > 0 &&
    html` in ${places.slice(0, 3).join(', ')}${places.length > 3 && ' and others'}`
  }`

const style = html`<style>
  .mark { padding: 1px 7px; border-radius: 3px; background: var(--raised); font-size: 14px; font-weight: 600; }
  .mark.urgent { background: var(--alert-fill); color: var(--on-alert-fill); }
  .hide { padding: 4px 8px; font-size: 14px; }
  details { margin-top: 24px; }
  summary { min-height: 32px; color: var(--muted); cursor: pointer; }
  .panel .row:last-child { border-bottom: 0; }
  form { display: grid; gap: 8px; justify-items: start; margin: 20px 0; }
  form[hidden] { display: none; }
  textarea { box-sizing: border-box; width: 100%; padding: 10px; border: 1px solid var(--line); border-radius: 4px; background: transparent; color: inherit; font: inherit; }
</style>`

async function scan(list) {
  const { articles, isCut } = await flugpost.articles({ since: Date.now() - 30 * day }, 5000)
  const hits = []
  let texts = 0
  await flugpost.all(articles, async (article) => {
    const short = `${article.title}\n${article.excerpt}`
    let text = short
    // The name of the software is often only in the text, but loading every text would take long.
    if (isAbout(short) && texts++ < 500) {
      const { content } = await flugpost.call('articles.get', { id: article.id })
      text += content.replace(/<[^>]+>/g, ' ')
    }
    const found = softwareIn(list, text)
    const inTitle = matches(list, article.title).length > 0
    if (found.length > 0) hits.push({ article, found, inTitle, isUrgent: urgent.test(text) })
  })
  hits.sort(
    (a, b) =>
      b.isUrgent - a.isUrgent ||
      b.inTitle - a.inTitle ||
      b.article.publishedAt - a.article.publishedAt,
  )
  return { hits, checked: isCut ? `the newest ${articles.length} articles` : 'the last 30 days' }
}

/** Names that are left out, each with a button that brings it back. */
const leftOut = (ids, action, title, text) =>
  ids.length > 0 &&
  html`<details>
    <summary>${title}</summary>
    <p class="muted">${text}</p>
    <nav>${ids.slice(0, 200).map((id) => html`<button class="hide" ${action}="${id}">${id}</button>`)}</nav>
  </details>`

async function page(message = '') {
  const list = watched()
  const { hits, checked } = list.size > 0 ? await scan(list) : { hits: [], checked: '' }
  const sources = flugpost.kept?.sources ?? []
  const hidden = flugpost.kept?.hidden ?? []
  const unclear = [...list.values()].filter(({ isEveryday }) => isEveryday).map(({ name }) => name)
  const main = flugpost.show(html`${style}<h1>My software</h1>
    <p class="muted">
      ${
        list.size === 0
          ? 'Add the software you use, and this page shows the news about it.'
          : `${count(list.size, 'name')} from ${[flugpost.kept?.typed && 'your list', ...sources.map(({ label }) => label)].filter(Boolean).join(', ')}. ${count(hits.length, 'article')} in ${checked}`
      }
    </p>
    <nav>
      ${list.size > 0 ? html`<button data-do="names">${flugpost.kept?.typed ? 'Change my list' : 'Type names'}</button>` : ''}
      <button data-do="file">Add an SBOM file</button>
      ${settings.address && settings.key ? html`<button data-do="server">Load from Dependency-Track</button>` : ''}
      ${sources.length > 0 ? html`<button data-do="forget">Remove the loaded names</button>` : ''}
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
    )}
    ${hits.length > 60 && html`<p class="muted">${hits.length - 60} more are not shown.</p>`}
    ${leftOut(
      unclear,
      html`data-always`,
      count(unclear.length, 'name that is an everyday word', 'names that are everyday words'),
      'These count only when an article makes it clear, as in “React 19” or “Next.js”. Choose one to watch the word everywhere.',
    )}
    ${leftOut(
      hidden,
      html`data-show`,
      `${count(hidden.length, 'name')} you ignore`,
      'Choose one to watch it again.',
    )}`)

  const field = main.querySelector('input[type="file"]')
  const status = main.querySelector('[role="status"]')
  const add = async (read, label) => {
    try {
      const parts = shorten(await read())
      const others = sources.filter((source) => source.label !== label)
      const all = parts.length
      let size = JSON.stringify([others, parts]).length
      while (size > room && parts.length > 0) size -= JSON.stringify(parts.pop()).length + 1
      await flugpost.keep({ ...flugpost.kept, sources: [...others, { label, parts }] })
      await page(
        parts.length === all
          ? `${count(all, 'name')} loaded from ${label}.`
          : `${parts.length} of ${all} names loaded from ${label}. There is no room for the others.`,
      )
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
    if (button.dataset.show) {
      const { show: id } = button.dataset
      await flugpost.keep({ ...flugpost.kept, hidden: hidden.filter((name) => name !== id) })
      await page(`“${id}” is watched again.`)
    }
    if (button.dataset.always) {
      const { always: id } = button.dataset
      await flugpost.keep({ ...flugpost.kept, always: [...(flugpost.kept?.always ?? []), id] })
      await page(`“${id}” is watched everywhere from now on.`)
    }
    if (button.dataset.do === 'file') field.click()
    if (button.dataset.do === 'names') {
      main.querySelector('form').hidden = false
      main.querySelector('textarea').focus()
    }
    if (button.dataset.do === 'forget') {
      await flugpost.keep({ ...flugpost.kept, sources: [] })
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
  const found = softwareIn(watched(), `${article.title}\n${article.text}`)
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
    const [first] = softwareIn(list, `${title}\n${excerpt}`)
    if (first && urgent.test(`${title}\n${excerpt}`)) flugpost.toast(`${first.name}: ${title}`)
  }
})
