// Studies have a number, the DOI. Crossref knows what stands behind it, and which studies were withdrawn.
const { html } = flugpost
/** Old websites write ö as %F6, which nothing can read. It must not keep the rest from being read. */
const readable = (text) =>
  text.replace(/(?:%[\da-f]{2})+/gi, (signs) => {
    try {
      return decodeURI(signs)
    } catch {
      return signs
    }
  })

function find({ url, markdown }) {
  const text = readable(`${url ?? ''} ${markdown}`)
  const found = (text.match(/\b10\.\d{4,9}\/[^\s"'<>[\]|\\]+/g) ?? []).map((doi) => {
    // A closing bracket belongs to the number only if it was opened in it.
    let clean = doi.replace(/[?#].*$/, '').replace(/[.,;:*_]+$/, '')
    while (clean.endsWith(')') && !clean.includes('(')) clean = clean.slice(0, -1)
    return clean.replace(/\/(full|abstract|pdf|epdf|html)$/i, '').toLowerCase()
  })
  // Nature leaves the first half of the number out of its addresses.
  const nature = [...text.matchAll(/nature\.com\/articles\/([sd]\d{5}-[\w-]+)/g)].map(
    ([, id]) => `10.1038/${id}`,
  )
  return [...new Set([...found, ...nature])].slice(0, 5)
}

async function ask(path) {
  try {
    const answer = await flugpost.fetch(`https://api.crossref.org/${path}`)
    return answer.ok ? answer.json().message : undefined
  } catch {}
}

const plain = (text) => text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')

flugpost.on('articlePanel', async ({ article }) => {
  const studies = await Promise.all(
    find(article).map(async (doi) => {
      const [work, notices] = await Promise.all([
        ask(`works/${encodeURIComponent(doi)}`),
        ask(`works?filter=updates:${encodeURIComponent(doi)}&rows=5`),
      ])
      if (!work) return
      const changes = (notices?.items ?? []).flatMap((notice) => notice['update-to'] ?? [])
      return {
        doi,
        title: plain(work.title?.[0] ?? doi),
        journal: plain(work['container-title']?.[0] ?? work.publisher ?? ''),
        year: work.issued?.['date-parts']?.[0]?.[0],
        authors: (work.author ?? []).map(({ family, name }) => family ?? name).filter(Boolean),
        cited: work['is-referenced-by-count'] ?? 0,
        isDraft: work.type === 'posted-content',
        isWithdrawn: changes.some(
          ({ type, DOI }) =>
            /retract|withdraw|removal/.test(type ?? '') && DOI?.toLowerCase() === doi,
        ),
      }
    }),
  )
  const known = studies.filter(Boolean)
  if (known.length === 0) return
  flugpost.show(html`<style>
      .alert { padding: 1px 7px; border-radius: 3px; background: var(--alert-fill); color: var(--on-alert-fill); font-size: 14px; }
      .row:last-of-type { border-bottom: 0; }
    </style>
    <h2>${known.length === 1 ? 'The study behind this' : 'The studies behind this'}</h2>
    ${known.map(
      (study) => html`<div class="row"><div>
        <a href="https://doi.org/${study.doi}"><strong>${study.title}</strong></a>
        ${study.isWithdrawn && html`<strong class="alert">Withdrawn</strong>`}
        <div class="muted">${[
          study.authors.length > 3 ? `${study.authors[0]} and others` : study.authors.join(', '),
          study.journal,
          study.year,
          study.isDraft && 'not reviewed yet',
          study.cited > 0 &&
            `cited ${study.cited === 1 ? 'once' : `${study.cited.toLocaleString(flugpost.locale)} times`}`,
        ]
          .filter(Boolean)
          .join(', ')}</div>
      </div></div>`,
    )}
    <p class="muted" style="margin: 10px 0 0">From Crossref and Retraction Watch</p>`)
})
