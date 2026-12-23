// An example of a page. Everything a plugin can use is described in docs/plugins.md.
const day = 86_400_000
const minor = new Set(
  `about after again against almost also around back because been before being between both cannot could does
  down during each eight eleven even every first five four from gets have here into its just like made make
  makes many more most much need never nine next now off once only other over says should seven some still such
  take than that the their them then there these they this those three through today under until very want wants
  what when where which while will with without would year years your sechs sieben acht neun zehn drei vier fünf
  aber alle auch beim dass dem den der des die doch durch eine einem einen einer eines für hier jetzt kann kein
  keine mehr mit nach nicht noch nur ohne oder schon sein sich sind über und unter vom von vor warum was wenn
  werden wieder wird zum zur zwei jahre avec dans des les pour qui sur une aux est pas plus como con del los las
  para por que`.split(/\s+/),
)

const style = document.createElement('style')
style.textContent = `
  body { max-width: 760px; margin-inline: auto; padding-block: 32px 64px; }
  h1 { font-size: 28px; font-weight: 600; margin: 0 0 4px; }
  .muted { color: var(--muted); }
  nav { display: flex; gap: 8px; margin: 20px 0 24px; }
  nav button { background: transparent; color: var(--ink); box-shadow: inset 0 0 0 1px var(--line); }
  nav button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); box-shadow: none; }
  details { border-bottom: 1px solid var(--line); }
  summary { display: grid; grid-template-columns: 9em 1fr auto; align-items: center; gap: 16px; min-height: 44px; cursor: pointer; list-style: none; }
  summary b { overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
  summary i { height: 10px; background: var(--accent); }
  ul { margin: 0 0 16px; padding-inline-start: 1.2em; line-height: 1.5; }
  li + li { margin-top: 6px; }`
document.head.append(style)

const element = (name, text, values = {}) =>
  Object.assign(document.createElement(name), text ? { textContent: text } : {}, values)

/** Counts in how many headlines a word stands, not how often it is used. */
function count(articles) {
  const found = new Map()
  for (const article of articles) {
    const words = new Set(article.title.match(/[\p{L}][\p{L}\p{N}’'-]{3,}/gu) ?? [])
    for (const word of words) {
      const key = word.toLowerCase().replace(/[’']s$/, '')
      if (minor.has(key)) continue
      const entry = found.get(key) ?? { word: key[0].toUpperCase() + key.slice(1), articles: [] }
      entry.articles.push(article)
      found.set(key, entry)
    }
  }
  return [...found.values()]
    .filter(({ articles }) => articles.length > 1)
    .sort((a, b) => b.articles.length - a.articles.length)
    .slice(0, 25)
}

async function show(days) {
  const { feeds } = await flugpost.call('feeds.list')
  const names = new Map(feeds.map(({ id, title }) => [id, title]))
  const { articles } = await flugpost.call('articles.list', {
    since: Date.now() - days * day,
    limit: 200,
  })
  const words = count(articles)
  const nav = element('nav')
  for (const option of [1, 7, 30])
    nav.append(
      element('button', option === 1 ? 'Today' : `${option} days`, {
        ariaPressed: String(option === days),
        onclick: () => show(option),
      }),
    )
  const rows = words.map(({ word, articles: list }) => {
    const row = element('details')
    const summary = element('summary')
    const bar = element('i')
    bar.style.width = `${(list.length / words[0].articles.length) * 100}%`
    summary.append(element('b', word), bar, element('span', String(list.length)))
    const titles = element('ul')
    for (const { title, feedId } of list) {
      const line = element('li', `${title} `)
      line.append(element('span', names.get(feedId), { className: 'muted' }))
      titles.append(line)
    }
    row.append(summary, titles)
    return row
  })
  document.querySelector('main')?.remove()
  const main = element('main')
  main.append(
    element('h1', 'Trends'),
    element('div', `Words in the headlines of ${articles.length} articles`, { className: 'muted' }),
    nav,
    ...(rows.length > 0 ? rows : [element('p', 'No word stands out in this time.')]),
  )
  document.body.append(main)
}

flugpost.on('page', () => show(7))
