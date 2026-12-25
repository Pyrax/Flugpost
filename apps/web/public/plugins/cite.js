const pad = (number) => String(number).padStart(2, '0')
const months =
  'January February March April May June July August September October November December'.split(' ')

/** The people behind an article, surname and first names apart. "dpa" or "Reuters Staff" stay as they are. */
const people = (author) =>
  author
    .replace(/^(?:by|von|par|por)\s+(?=\p{Lu})/iu, '')
    .split(/\s*(?:,|;|&|\band\b|\bund\b)\s*/)
    .filter(Boolean)
    .map((name) => {
      const [, first, last] =
        /^(\p{Lu}[\p{L}.'’-]*(?: \p{Lu}[\p{L}.'’-]*){0,2}) ((?:(?:van|von|de|der|den|del|di|da|la|le|zu) )*\p{Lu}[\p{L}'’-]+)$/u.exec(
          name,
        ) ?? []
      return !last || /\b(?:the|staff|team|news|press|desk|agency|editors?|redaktion)\b/i.test(name)
        ? { name, last: name }
        : { name, first, last }
    })
/** MLA writes out the short ones. */
const short = (month) =>
  month.length < 5 ? month : `${month.slice(0, month === 'September' ? 4 : 3)}.`
/** A headline such as "Is it over?" gets no other full stop. */
const ended = (text) => (/[.?!…]["'”’»]?$/.test(text) ? text : `${text}.`)
const turned = ({ first, last }) => (first ? `${last}, ${first}` : last)
const initials = ({ first, last }) =>
  first
    ? `${last}, ${first
        .split(/[ .]+/)
        .filter(Boolean)
        .map((name) => `${name[0]}.`)
        .join(' ')}`
    : last
const list = (names, and) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')}${and}${names.at(-1)}` : (names[0] ?? '')
/** Only the first name is turned around, and more than two people become "et al.". */
const mla = (author) => {
  const [first, second, ...rest] = people(author)
  if (!first) return ''
  if (rest.length > 0) return `${turned(first)}, et al. `
  return `${ended(`${turned(first)}${second ? `, and ${second.name}` : ''}`)} `
}

const styles = {
  apa: ({ author, title, site, url, date }) =>
    `${ended(author ? list(people(author).map(initials), ', & ') : site)} (${date.getFullYear()}, ${months[date.getMonth()]} ${date.getDate()}). ${ended(title)} ${author ? `${ended(site)} ` : ''}${url}`,
  mla: ({ author, title, site, url, date }) =>
    `${mla(author)}“${ended(title)}” ${site}, ${date.getDate()} ${short(months[date.getMonth()])} ${date.getFullYear()}, ${url}.`,
  chicago: ({ author, title, site, url, date }) =>
    `${mla(author)}“${ended(title)}” ${site}, ${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}. ${url}.`,
  din: ({ author, title, site, url, date, today }) =>
    `${author ? `${people(author).map(turned).join('; ')}: ` : ''}${ended(title)} In: ${site} [online], ${iso(date)} [Zugriff am: ${iso(today)}]. Verfügbar unter: ${url}`,
}
const iso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

function bibtex({ author, title, site, url, date, today }) {
  const word = (text) =>
    text
      .normalize('NFD')
      .replace(/[^\w ]/g, '')
      .split(' ')
  const key = [
    word(author ? people(author)[0].last : site).at(-1),
    date.getFullYear(),
    word(title).find(({ length }) => length > 3),
  ]
  const clean = (text) => text.replace(/[{}\\]/g, '').replace(/([&%$#_])/g, '\\$1')
  return `@online{${key.join('').toLowerCase()},
  author = {${author ? people(author).map(turned).map(clean).join(' and ') : `{${clean(site)}}`}},
  title = {{${clean(title)}}},
  organization = {${clean(site)}},
  date = {${iso(date)}},
  url = {${url}},
  urldate = {${iso(today)}}
}`
}

flugpost.on('articleAction', ({ action, article }) => {
  const facts = {
    ...article,
    author: article.author ?? '',
    site: article.feedTitle,
    url: article.url ?? '',
    date: new Date(article.publishedAt),
    today: new Date(),
  }
  if (action === 'bibtex') flugpost.copy(bibtex(facts))
  if (action === 'link') flugpost.copy(`[${facts.title.replace(/([[\]])/g, '\\$1')}](${facts.url})`)
  if (action === 'citation') flugpost.copy((styles[flugpost.settings.style] ?? styles.apa)(facts))
})
