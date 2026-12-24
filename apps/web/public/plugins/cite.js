const pad = (number) => String(number).padStart(2, '0')
const months =
  'January February March April May June July August September October November December'.split(' ')

const styles = {
  apa: ({ author, title, site, url, date }) =>
    `${author || site}. (${date.getFullYear()}, ${months[date.getMonth()]} ${date.getDate()}). ${title}. ${author ? `${site}. ` : ''}${url}`,
  mla: ({ author, title, site, url, date }) =>
    `${author ? `${author}. ` : ''}“${title}.” ${site}, ${date.getDate()} ${months[date.getMonth()].slice(0, 3)}. ${date.getFullYear()}, ${url}.`,
  chicago: ({ author, title, site, url, date }) =>
    `${author ? `${author}. ` : ''}“${title}.” ${site}, ${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}. ${url}.`,
  din: ({ author, title, site, url, date, today }) =>
    `${author ? `${author}: ` : ''}${title}. In: ${site} [online], ${iso(date)} [Zugriff am: ${iso(today)}]. Verfügbar unter: ${url}`,
}
const iso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

function bibtex({ author, title, site, url, date, today }) {
  const word = (text) =>
    text
      .normalize('NFD')
      .replace(/[^\w ]/g, '')
      .split(' ')
  const key = [
    word(author || site).at(-1),
    date.getFullYear(),
    word(title).find(({ length }) => length > 3),
  ]
  const clean = (text) => text.replace(/[{}\\]/g, '').replace(/([&%$#_])/g, '\\$1')
  return `@online{${key.join('').toLowerCase()},
  author = {${clean(author || site)}},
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
