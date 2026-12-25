const { html, settings } = flugpost
const number = String.raw`(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)`

/** The unit as written, what it becomes, and how. */
const units = {
  metric: [
    [/miles per hour|mph/, 'km/h', 1.609344],
    [/square miles?|sq\.? mi/, 'km²', 2.589988],
    [/square f(?:ee|oo)t|sq\.? ?ft/, 'm²', 0.092903],
    [/miles?/, 'km', 1.609344],
    [/f(?:ee|oo)t|ft/, 'm', 0.3048],
    [/inch(?:es)?/, 'cm', 2.54],
    [/yards?/, 'm', 0.9144],
    [/acres?/, 'ha', 0.404686],
    [/pounds?|lbs?/, 'kg', 0.45359237],
    [/ounces?|oz/, 'g', 28.349523],
    [/gallons?/, 'l', 3.785412],
    [/(?:degrees )?Fahrenheit|°\s?F/, '°C', (value) => ((value - 32) * 5) / 9],
  ],
  us: [
    [/kilomet(?:re|er)s per hour|km\/h|kph/, 'mph', 1 / 1.609344],
    [/square kilomet(?:re|er)s?|km²/, 'sq mi', 0.386102],
    [/square met(?:re|er)s?|m²/, 'sq ft', 10.7639],
    [/kilomet(?:re|er)s?|km/, 'miles', 1 / 1.609344],
    [/centimet(?:re|er)s?|cm/, 'inches', 1 / 2.54],
    [/met(?:re|er)s?/, 'feet', 3.28084],
    [/hectares?/, 'acres', 2.47105],
    [/kilograms?|kilos?|kg/, 'pounds', 2.204623],
    [/lit(?:re|er)s?/, 'gallons', 0.264172],
    [/(?:degrees )?Celsius|°\s?C/, '°F', (value) => (value * 9) / 5 + 32],
  ],
}

/** As exact as the number in the article, not more. */
function round(value, written) {
  if (value === 0) return '0'
  const digits = Math.max(2, written.replace(/\D/g, '').replace(/^0+|0+$/g, '').length)
  const rounded = Number(value.toPrecision(Math.min(digits, 5)))
  return rounded.toLocaleString(flugpost.locale, { maximumFractionDigits: 2 })
}

const weight = /weigh|heav|lift|cargo|load|lighter|\blost\b|gained/i
const money =
  /cost|pric|pay|paid|fine|sterling|worth|salar|wage|£|ticket|fee|budget|spen[dt]|loan|debt|tax|rent|bill|earn|sold|sell|raise|fund|invest|save/i

/** In Britain, a pound is money as well. */
function isMoney(unit, many, text, at) {
  if (!unit.startsWith('pound')) return false
  // Only this sentence, because the next one may be about something else.
  const end = /[.!?]\s/
  const around = `${text.slice(0, at).split(end).at(-1)}${text.slice(at).split(end)[0]}`
  return !weight.test(around) && (Boolean(many) || money.test(around))
}

function find(text) {
  const found = new Map()
  let rest = text
  for (const [unit, target, how] of units[settings.to] ?? units.metric) {
    const pattern = new RegExp(
      `(?<![\\w$€£.,])${number}(?:[ -]|\\s)?(million |billion )?(${unit.source})(?![\\w²³])`,
      'g',
    )
    rest = rest.replace(pattern, (whole, written, many = '', name, at) => {
      if (isMoney(name, many, rest, at)) return whole
      const value = Number(written.replaceAll(',', ''))
      const result = typeof how === 'function' ? how(value) : value * how
      // Weather is a feeling: whole degrees are enough.
      const shown = typeof how === 'function' ? String(Math.round(result)) : round(result, written)
      found.set(whole.replace(/\s+/g, ' '), `${shown} ${many}${target}`)
      // Taken out, so that "miles per hour" is not found again as "miles".
      return ' '
    })
  }
  return [...found]
}

flugpost.on('articlePanel', ({ article }) => {
  const found = find(article.text)
  if (found.length === 0) return
  flugpost.show(html`<style>
      dl { display: flex; flex-wrap: wrap; gap: 6px 28px; margin: 0; }
      dl div { display: flex; gap: 8px; }
      dt { color: var(--muted); }
      dd { margin: 0; font-weight: 600; }
    </style>
    <h2>${settings.to === 'us' ? 'In miles and pounds' : 'In metric units'}</h2>
    <dl>${found.slice(0, 16).map(([from, to]) => html`<div><dt>${from}</dt><dd>${to}</dd></div>`)}</dl>`)
})
