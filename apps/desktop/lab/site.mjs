// Two invented newspapers for the emulator, with every kind of letter that real feeds have.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'

const photos = process.env.PHOTOS ?? 'apps/web/src/client/demo/photos'
const host = '10.0.2.2'
const ago = (hours) => new Date(Date.now() - hours * 3600e3).toUTCString()
const cafe = 'Cafe\u0301 am Mu\u0308hlenweg o\u0308ffnet wieder' // with separate marks
const papers = {
  8081: {
    name: 'Küstenblatt',
    lang: 'de',
    list: [
      [
        'Sturmflut an der Nordsee: Fähren nach Föhr und Amrum fallen aus',
        'Die Behörden warnen vor überfluteten Straßen. Größere Schäden gab es bisher nicht.',
        1,
      ],
      [cafe, 'Der Betreiber hofft auf Gäste aus der ganzen Region.', 3],
      [
        'Élysée: «Nous n’avons pas dit notre dernier mot»',
        'Ein Gespräch über Europa, geführt in Paris.',
        5,
      ],
      ['東京で大雪、交通に影響 ❄️', '鉄道と空の便に遅れが出ている。', 7],
      [
        'ﬁ ligatures & <b>markup</b> in a title: ½ price, № 5',
        'Old letters that newer programs write differently.',
        9,
      ],
    ],
  },
  // Android freezes an app after ten seconds when it doesn't know that the app is at work.
  8083: {
    name: 'Slow Post',
    lang: 'en',
    wait: 14_000,
    // The second one goes when someone asks for "/one".
    list: [
      ['CVE-2026-7777 stops the cranes', 'The harbour waits for an update.', 0],
      ['Libraries close their old catalogue after CVE-2026-8888', 'Readers ask at the desk.', 0],
    ],
  },
  8082: {
    name: 'Harbour Times',
    lang: 'en',
    list: [
      [
        'Sturmflut an der Nordsee: Ferries to Föhr and Amrum cancelled',
        'Authorities warn of flooded streets along the North Sea coast.',
        2,
      ],
      [
        'São Paulo opens its first night market in 20 years',
        'Traders expect a hundred thousand visitors 🎉',
        4,
      ],
      ['الميناء يفتح أبوابه من جديد', 'خبر قصير من الميناء.', 6],
      [
        'Critical flaw in OpenSSL: update your servers today',
        'CVE-2026-12345 is already being used in attacks.',
        8,
      ],
      [
        'Night Radio: the harbour sleeps',
        'An hour with the people who work at night.',
        0.2,
        'tone',
      ],
    ],
  },
}

import { readdirSync } from 'node:fs'

const files = readdirSync(photos).filter((f) => f.endsWith('.webp'))
/** Five minutes of a quiet tone. */
const rate = 8000
const tone = Buffer.alloc(44 + rate * 300)
tone.write('RIFF', 0)
tone.writeUInt32LE(36 + rate * 300, 4)
tone.write('WAVEfmt ', 8)
tone.writeUInt32LE(16, 16)
tone.writeUInt16LE(1, 20)
tone.writeUInt16LE(1, 22)
tone.writeUInt32LE(rate, 24)
tone.writeUInt32LE(rate, 28)
tone.writeUInt16LE(1, 32)
tone.writeUInt16LE(8, 34)
tone.write('data', 36)
tone.writeUInt32LE(rate * 300, 40)
for (let i = 0; i < rate * 300; i++)
  tone[44 + i] = 128 + 20 * Math.sin((i * 2 * Math.PI * 440) / rate)
/** Fifteen minutes with a high rate, so that only a few seconds of it are loaded ahead. */
const wide = 176_400
const radio = Buffer.from(tone.subarray(0, 44))
const radioLength = 44 + wide * 900
radio.writeUInt32LE(radioLength - 8, 4)
radio.writeUInt16LE(2, 22)
radio.writeUInt32LE(44_100, 24)
radio.writeUInt32LE(wide, 28)
radio.writeUInt16LE(4, 32)
radio.writeUInt16LE(16, 34)
radio.writeUInt32LE(radioLength - 44, 40)
const wave = Buffer.alloc(wide)
for (let i = 0; i < 44_100; i++)
  for (const side of [0, 2])
    wave.writeInt16LE(Math.round(900 * Math.sin((i * 2 * Math.PI * 440) / 44_100)), i * 4 + side)
let isDown = false
function sendRadio(req, res) {
  if (isDown) return req.socket.destroy()
  let at = Number(/bytes=(\d+)/.exec(req.headers.range)?.[1] ?? 0)
  res.writeHead(req.headers.range ? 206 : 200, {
    'content-type': 'audio/wav',
    'accept-ranges': 'bytes',
    'content-length': radioLength - at,
    ...(req.headers.range && { 'content-range': `bytes ${at}-${radioLength - 1}/${radioLength}` }),
  })
  // A little faster than it plays.
  const timer = setInterval(() => {
    if (isDown || req.socket.destroyed) {
      clearInterval(timer)
      return req.socket.destroy()
    }
    const parts = []
    for (let left = Math.min(wide / 2, radioLength - at); left > 0; ) {
      const from = at < 44 ? radio.subarray(at) : wave.subarray((at - 44) % wide)
      const part = from.subarray(0, left)
      parts.push(part)
      at += part.length
      left -= part.length
    }
    res.write(Buffer.concat(parts))
    if (at < radioLength) return
    clearInterval(timer)
    res.end()
  }, 300)
}
const esc = (t) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
for (const [port, { name, lang, list, wait = 0 }] of Object.entries(papers))
  createServer((req, res) => {
    console.log(
      new Date().toISOString().slice(14, 23),
      port,
      req.method,
      req.url,
      String(req.headers['user-agent']).slice(0, 40),
    )
    const base = `http://${host}:${port}`
    const send = (type, body, status = 200) => {
      res.writeHead(status, {
        'content-type': type,
        'cross-origin-resource-policy': 'cross-origin',
      })
      res.end(body)
    }
    if (req.url.startsWith('/photo/'))
      return send('image/webp', readFileSync(`${photos}/${req.url.slice(7)}`))
    if (req.url.startsWith('/radio.wav')) return sendRadio(req, res)
    if (req.url === '/down' || req.url === '/up') {
      isDown = req.url === '/down'
      return send('text/plain', 'Done')
    }
    if (req.url === '/tone.wav') {
      const [, from = 0, to = tone.length - 1] = /bytes=(\d+)-(\d+)?/.exec(req.headers.range) ?? []
      const part = tone.subarray(Number(from), Number(to) + 1)
      res.writeHead(req.headers.range ? 206 : 200, {
        'content-type': 'audio/wav',
        'accept-ranges': 'bytes',
        'content-length': part.length,
        ...(req.headers.range && { 'content-range': `bytes ${from}-${to}/${tone.length}` }),
      })
      return res.end(part)
    }
    if (req.url === '/feed.xml')
      return setTimeout(
        send,
        wait,
        'application/rss+xml; charset=utf-8',
        `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>${name}</title><link>${base}/</link><description>News from the coast</description><language>${lang}</language>${list.map(([title, text, hours, sound], i) => `<item><title>${esc(title)}</title><link>${base}/a/${i}</link><guid>${base}/a/${i}</guid><pubDate>${ago(hours)}</pubDate><description>${esc(text)}</description><media:content url="${base}/photo/${files[(i + Number(port)) % files.length]}" medium="image" type="image/webp"/>${sound ? `<enclosure url="${base}/tone.wav" type="audio/wav" length="${tone.length}"/>` : ''}</item>`).join('')}</channel></rss>`,
      )
    const article = /^\/a\/(\d)$/.exec(req.url)
    if (article?.[1] === '3') return send('text/plain', 'No', 403)
    if (article) {
      const [title, text] = list[article[1]]
      return send(
        'text/html; charset=utf-8',
        `<!doctype html><html lang="${lang}"><head><title>${esc(title)} | ${name}</title><meta property="og:title" content="${esc(title)}"></head><body><nav><a href="/">Start</a></nav><article><h1>${esc(title)}</h1><p class="byline">Von Jörg Müßig</p>${Array.from({ length: 9 }, (_, i) => `${i === 3 ? `<figure><img src="/photo/${files[0]}" width="1200" height="800"><figcaption>The harbour in the morning</figcaption></figure>` : i === 7 ? `<p><img src="/photo/${files[1]}"></p>` : ''}<p>${port === '8082' && i === 0 ? 'Early in the morning everything was still quiet.' : text} Absatz ${i + 1}: Die Fähre fährt über die Förde, so heißt es, und die Leute an den Häfen warten geduldig, während der Wind stärker wird und die Wellen höher schlagen. ${cafe}.</p>`).join('')}</article></body></html>`,
      )
    }
    if (req.url === '/one') return send('text/plain', String(list.splice(1).length))
    if (req.url === '/')
      return send(
        'text/html; charset=utf-8',
        `<!doctype html><html lang="${lang}"><head><title>${name}</title><link rel="alternate" type="application/rss+xml" title="${name}" href="/feed.xml"></head><body><h1>${name}</h1></body></html>`,
      )
    send('text/plain', 'Not here', 404)
  }).listen(Number(port), '0.0.0.0')
