// A page with buttons. Everything a plugin can use is described in docs/plugins.md.
const { html } = flugpost
const day = 86_400_000
const minor = new Set(
  `about after again against almost also around back because been before being between both cannot could does
  down during each eight eleven even every first five four from gets have here into its just like made make
  makes many more most much need never nine next now off once only other over says should seven some still such
  take than that the their them then there these they this those three through today under until very want wants
  what when where which while will with without would year years your sechs sieben acht neun zehn drei vier fünf
  aber alle auch beim dass dem den der des die doch durch eine einem einen einer eines für hier jetzt kann kein
  keine mehr mit nach nicht noch nur ohne oder schon sein sich sind über und unter vom von vor warum was wenn
  werden wieder wird zum zur zwei jahre avec dans des les pour qui sur une aux est pas plus como con del las los
  para por que
  could might must every really actually going goes gets getting look looks looking thing things best better good
  great week weeks month months today's here's don't won't can't isn't doesn't it's that's what's i'm you're
  we're they're video watch live update updates news latest report reports says announces announced launches
  including inside another using used uses users people time times back first second last long high part ways
  shows show tell tells told being them week's full real right left soon since without within behind across
  diese dieser dieses diesen diesem jede jeder jedes ihre ihrer ihren ihrem ihnen seine seiner seinen seinem gegen
  zwischen bereits immer viele vielen mehrere heute gestern morgen neue neuer neues neuen neuem soll sollen sollte
  will wollen muss müssen könnte könnten darf dürfen macht machen gibt geht kommt kommen steht stehen lässt lassen
  sagt etwa damit deshalb weil dann wieso weshalb weiter weitere weiteren ohne trotz statt seit während sowie unser
  unsere euch alles nichts etwas ganz sehr knapp rund prozent millionen milliarden jahr jahren jahres tage tagen
  uhr deutsche deutschen wohl fast doppelt hatte hatten haben habe hast wurde wurden würde bleibt bleiben
  cette ces son ses leur leurs mais comment pourquoi entre après avant sans sous selon tout tous toute faut fait
  este esta estos estas pero como cuando donde sobre entre desde hasta más todo todos`.split(/\s+/),
)

/** Counts in how many headlines a word stands, not how often it is used. */
function count(articles) {
  const found = new Map()
  for (const article of articles)
    for (const word of new Set(article.title.match(/[\p{L}][\p{L}\p{N}’'-]{3,}/gu))) {
      const whole = word.toLowerCase().replace(/’/g, "'")
      const key = whole.replace(/'s$/, '')
      if (minor.has(whole) || minor.has(key)) continue
      const entry = found.get(key) ?? { word: key[0].toUpperCase() + key.slice(1), articles: [] }
      entry.articles.push(article)
      found.set(key, entry)
    }
  return [...found.values()]
    .filter(({ articles }) => articles.length > 1)
    .sort((a, b) => b.articles.length - a.articles.length)
    .slice(0, 25)
}

const { feeds } = await flugpost.call('feeds.list')
const names = new Map(feeds.map(({ id, title }) => [id, title]))

async function show(days) {
  const { articles, isCut } = await flugpost.articles({ since: Date.now() - days * day }, 3000)
  const words = count(articles)
  const main = flugpost.show(html`
    <style>
      details { border-bottom: 1px solid var(--line); }
      summary { display: grid; grid-template-columns: 9em 1fr auto; align-items: center; gap: 16px; min-height: 44px; cursor: pointer; list-style: none; }
      summary b { overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
      summary i { height: 10px; background: var(--accent); }
      ul { margin: 0 0 16px; padding-inline-start: 1.2em; }
      li { margin-top: 6px; }
    </style>
    <h1>Trends</h1>
    <div class="muted">Words in the headlines of ${isCut ? 'the newest ' : ''}${articles.length} articles</div>
    <nav>${[1, 7, 30].map(
      (option) => html`<button data-days="${option}" aria-pressed="${option === days}">
        ${option === 1 ? 'Today' : `${option} days`}
      </button>`,
    )}</nav>
    ${words.map(
      ({ word, articles: list }) => html`<details>
        <summary>
          <b>${word}</b>
          <i style="width: ${(list.length / words[0].articles.length) * 100}%"></i>
          <span>${list.length}</span>
        </summary>
        <ul>${list.map(
          ({ id, title, feedId }) =>
            html`<li><a data-article="${id}">${title}</a> <span class="muted">${names.get(feedId)}</span></li>`,
        )}</ul>
      </details>`,
    )}
    ${words.length === 0 && html`<p>No word stands out in this time.</p>`}
  `)
  main.onclick = ({ target }) => {
    const button = target.closest('[data-days]')
    if (button) void show(Number(button.dataset.days))
  }
}

flugpost.on('page', () => show(7))
