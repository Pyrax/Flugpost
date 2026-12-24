flugpost.on('articleAction', async ({ action, article }) => {
  if (!article.url) return flugpost.toast('This article has no address.')
  if (action === 'save') return flugpost.open(`https://web.archive.org/save/${article.url}`)
  const answer = await flugpost.fetch(
    `https://archive.org/wayback/available?url=${encodeURIComponent(article.url)}`,
  )
  const copy = answer.ok ? answer.json().archived_snapshots?.closest : undefined
  if (copy?.available) flugpost.open(copy.url.replace(/^http:/, 'https:'))
  else flugpost.toast('No copy yet. “Save to the web archive” makes one.')
})
