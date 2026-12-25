import { describe, expect, test, vi } from 'vitest'
import { toHtml } from '../src/content/html.ts'
import { parseContent } from '../src/content/nodes.ts'
import { escapeHtml } from '../src/content/text.ts'
import type { Host } from '../src/index.ts'
import { fits } from '../src/mail/choice.ts'
import { readDesign, readPlain, unfold } from '../src/mail/letter.ts'
import { open, openPost, withMailbox } from '../src/mail/post.ts'
import { providerOf, serversIn } from '../src/mail/servers.ts'
import { contentsOf, readStructure } from '../src/mail/structure.ts'
import { Lines, readTokens, type Wire } from '../src/mail/wire.ts'
import { charsetIn, decode, folderName, readHeader, unpack } from '../src/mail/words.ts'

describe('reading emails', () => {
  test('tells senders apart', () => {
    const isFrom = (wanted: string, address: string, name = '') =>
      fits({ from: [wanted], subject: [] }, { from: { name, address }, subject: '' })
    expect(isFrom('Paper.example', 'news@paper.example')).toBe(true)
    expect(isFrom('@paper.example', 'x@mail.paper.example')).toBe(true)
    expect(isFrom('paper.example', 'x@notpaper.example')).toBe(false)
    expect(isFrom('news@paper.example', 'x-news@paper.example')).toBe(false)
    expect(isFrom('the paper', 'x@y.example', 'Jo at The Paper')).toBe(true)
  })

  test('reads what old and new programs write', () => {
    expect(readHeader('=?utf-8?Q?Gr=C3=BC=C3=9Fe?= =?ISO-8859-1?B?5PY=?= aus Z')).toBe(
      'Grüßeäö aus Z',
    )
    expect(readHeader('=?utf-8?Q?Was?=C3=9Cber_=C3=96l??= =?utf-8?Q?_ja?=')).toBe('Was?Über Öl? ja')
    expect(readHeader('=?utf-8?Q?=C3=96l?=50% off')).toBe('Öl50% off')
    expect(folderName('Entw&APw-rfe &- mehr')).toBe('Entwürfe & mehr')
    const bytes = new TextEncoder().encode('Gr=FC=\r\n=DFe')
    expect(decode(unpack(bytes, 'quoted-printable'), 'iso-8859-1')).toBe('Grüße')
    // Labels can be wrong, rare or only in the page.
    expect(decode(new TextEncoder().encode('Grüße'), 'iso-8859-1')).toBe('Grüße')
    expect(decode(Uint8Array.of(0x93, 0xfa, 0x96, 0x7b), 'CP932')).toBe('日本')
    const page = (name: string) => new TextEncoder().encode(`<html><meta charset="${name}">`)
    expect(charsetIn(page('windows-1251'))).toBe('windows-1251')
    for (const name of ['unicode', 'utf-8']) expect(charsetIn(page(name))).toBeUndefined()
    expect(readPlain('Hello <b>\n\n> old\n\nhttps://a.example/x?y=1&z=2.')).toContain(
      '<a href="https://a.example/x?y=1&amp;z=2">',
    )
  })

  test('keeps the links from the list at the top of a newsletter to its parts', () => {
    const { html } = readDesign(`<p><a href="#two">Two</a> <a href="#gone">Gone</a></p>
      <table><tr><td id="two"><h2>Two storks</h2></td></tr></table><p>End</p>`)
    expect(html).toBe('<p><a href="#two">Two</a> Gone</p><h2 id="two">Two storks</h2><p>End</p>')
    expect(toHtml(parseContent(html))).toBe(html)
  })

  test('takes the text out of a design, without tracking pictures and layout', () => {
    const { html, preview } = readDesign(`<style>p{color:red}</style>
      <div style="display:none">In short: storks are back.</div>
      <table><tr><td><h1>Storks</h1><img src="https://t.example/o.gif" width="1" height="1">
      <img src="http://192.168.0.1/x.png" width="300"><p onclick="x()">They <b>fly</b>.</p>
      <img src="https://cdn.example/stork.jpg" alt="A stork" width="560"></td></tr></table>`)
    expect(preview).toBe('In short: storks are back.')
    expect(html).toBe(
      '<h2>Storks</h2><p>They <strong>fly</strong>.</p><img src="https://cdn.example/stork.jpg" alt="A stork">',
    )
  })

  test('keeps what a style says about titles and old prices, and nothing else of it', () => {
    const read = (source: string) => readDesign(source).html
    expect(
      read(`<table><tr><td><div style="font-size:20px;font-weight:700;color:red">New hours</div>
        <div style="background:url(https://t.example/x)">It costs <span style='text-decoration: line-through"x'>24 €</span> <span style="FONT-WEIGHT: BOLD !important">12 €</span>.</div></td></tr></table>`),
    ).toBe('<p><strong>New hours</strong></p><p>It costs <s>24 €</s> <strong>12 €</strong>.</p>')
    // Around paragraphs, rows and pictures, or a second time, a sign would only break the page.
    const bold = 'style="font: bold 14px Arial"'
    expect(read(`<div ${bold}><p>One</p><p>Two</p></div>`)).toBe('<p>One</p><p>Two</p>')
    expect(read(`<h2 ${bold}>One</h2><p ${bold}>Two <i ${bold}>three</i></p>`)).toBe(
      '<h2>One</h2><p><strong>Two <em>three</em></strong></p>',
    )
    const rows = `<tr ${bold}><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr>`
    expect(read(`<table ${bold}>${rows}</table>`)).toBe(read(`<table>${rows}</table>`))
    expect(read(`<table>${rows}</table>`)).not.toContain('strong')
    expect(read('<p style="mso-bidi-font-weight:bold;font-weight:400">One</p>')).toBe('<p>One</p>')
    expect(read(`<div ${bold}><center>One</center><section>Two</section></div>`)).toBe(
      '<p>One</p><p>Two</p>',
    )
    expect(read(`<p ${bold}>&nbsp;</p><p>One</p>`)).toBe('<p>One</p>')
  })

  test('keeps the spaces of code and tables, but not those of a paragraph', () => {
    const patch = '@@ -1 +1 @@\n \tint tries;\n+\tif (tries++ > 5) {\n+\t\tstop(<b>);\n+\t}'
    const table = '  Name          Price     Change\n  Flour 1kg      1.20       +20%'
    expect(readPlain(`Hello\n\n${patch}\n \t\n${table}\n\nBye`)).toBe(
      `<p>Hello</p><pre>${escapeHtml(patch)}</pre><pre>${table}</pre><p>Bye</p>`,
    )
    expect(readPlain('    One day a stork\ncame home.')).toBe(
      '<p>One day a stork<br>came home.</p>',
    )
    expect(readPlain('    A quote\n    of two lines')).toBe('<p>A quote<br>    of two lines</p>')
    expect(readPlain(' 1. One\n     and more')).toBe('<p>1. One<br>     and more</p>')
    // A phone would show a line of this length in a box to push sideways.
    const long = 'word '.repeat(30)
    expect(readPlain(`One\n    ${long}\nTwo`)).toMatch(/^<p>/)
  })

  test('is not held up by emails that are made to take long', () => {
    const start = performance.now()
    readPlain(`a${' '.repeat(200_000)}b`)
    readPlain('a\n'.repeat(300_000))
    readDesign(`<p style="${' font:'.repeat(60_000)}">One</p>`)
    // Without care, each of them takes seconds or fails.
    expect(performance.now() - start).toBeLessThan(3000)
  })

  test('reads thousands of pictures from inside as fast as those from the web', () => {
    const timeOf = (start: string) => {
      const pictures = Array.from({ length: 25_000 }, (_, id) => `<img src=${start}${id}>`).join('')
      const begin = performance.now()
      readDesign(pictures)
      return performance.now() - begin
    }
    expect(timeOf('cid:')).toBeLessThan(3 * timeOf('http://a.b/'))
  })

  test('knows the pictures that came along only by their numbers', () => {
    const pictures = new Map<string, number>()
    const read = (source: string) => readDesign(source, pictures).html.replace(/\s+/g, ' ')
    const written = 'data:image/png;base64,AA=='
    expect(
      read(`<p>Look:</p><img src="cid:one" alt="The winner" srcset="https://t.example/x 2x">
        <img src="${written}"><img src=" cid:one " width="300" height="200"><p>Bye</p>`),
    ).toBe(
      '<p>Look:</p><img src="cid:1" alt="The winner"><img src="cid:2"><img src="cid:1" width="300" height="200"><p>Bye</p>',
    )
    expect([...pictures.keys()]).toEqual(['cid:one', written])
    // What only looks like one from inside, or stands for something in another email, is none.
    for (const src of [
      '//t.example/x',
      'blob:https://t.example/x',
      'file:///x',
      'x.png',
      'ci\nd:1',
    ])
      expect(read(`Hi <img src="${src}" alt="there">`)).toBe('<p>Hi there </p>')
    read('<img src="cid:logo" width="32" height="32" alt="Logo">')
    expect(pictures.size).toBe(2)
    // A feed from the web has none either.
    expect(parseContent('<p>Hi</p><img src="cid:1">')).toHaveLength(1)
  })

  test('prefers the design to the plain text and names the files', () => {
    const [token] = readTokens([
      '((("TEXT" "PLAIN" NIL NIL NIL "7BIT" 9 1)("TEXT" "HTML" ("CHARSET" "UTF-8") NIL NIL "BASE64" 99 1) "ALTERNATIVE")("APPLICATION" "PDF" ("NAME" "bill.pdf") NIL NIL "BASE64" 5000 NIL ("ATTACHMENT" ("FILENAME" "bill.pdf"))) "MIXED")',
    ])
    const { texts, files } = contentsOf(readStructure(token))
    expect(texts.map(({ path, type }) => [path, type])).toEqual([['1.2', 'text/html']])
    expect(files).toEqual(['bill.pdf'])
  })

  test('tells signed emails from encrypted ones', () => {
    const packed = (kind: string) =>
      contentsOf(readStructure(['APPLICATION', 'PKCS7-MIME', ['SMIME-TYPE', kind], null, null]))
    expect(packed('signed-data')).toMatchObject({ isLocked: false, isSigned: true })
    expect(packed('enveloped-data')).toMatchObject({ isLocked: true, isSigned: false })
  })

  test('puts the name of a file together from its parts', () => {
    const nameOf = (...facts: string[]) =>
      contentsOf(readStructure(['APPLICATION', 'PDF', facts, null, null, 'BASE64', '1'])).files[0]
    expect(nameOf('NAME*0*', "utf-8''100%25%20M%C3", 'NAME*1*', '%A4rz', 'NAME*2', '%20.pdf')).toBe(
      '100% März%20.pdf',
    )
    expect(nameOf('NAME', 'Marz.pdf', 'NAME*', "iso-8859-1''M%E4rz.pdf")).toBe('März.pdf')
    expect(nameOf('NAME*0', '=?utf-8?Q?M=C3=A4', 'NAME*1', 'rz?=.pdf')).toBe('März.pdf')
  })

  test('names attached photos, but no picture of the design', () => {
    const photo = (name: string, way: string) =>
      `("IMAGE" "JPEG" ("NAME" "${name}") "<${name}@x>" NIL "BASE64" 5000 NIL ("${way}" ("FILENAME" "${name}")))`
    const design = `(("TEXT" "HTML" NIL NIL NIL "7BIT" 99 1)${photo('logo.png', 'INLINE')} "RELATED")`
    const [token] = readTokens([
      `(${design}${photo('one.jpg', 'ATTACHMENT')}${photo('two.jpg', 'INLINE')} "MIXED")`,
    ])
    expect(contentsOf(readStructure(token)).files).toEqual(['one.jpg', 'two.jpg'])
  })

  test('puts an answer together from any pieces, and stops at one without end', async () => {
    const wire = (chunks: string[]) => ({
      send: async () => {},
      receive: async () => new TextEncoder().encode(chunks.shift() ?? ''),
      close: () => {},
    })
    const lines = new Lines(wire(['* 1 FET', 'CH (BODY[1] {5', '}\r\na)\r', '\nb)\r\na1 OK\r\n']))
    const pieces = await lines.next()
    expect(readTokens(pieces)[3]).toMatchObject(['BODY[1]', new TextEncoder().encode('a)\r\nb')])
    expect(await lines.next()).toEqual(['a1 OK'])
    await expect(lines.next()).rejects.toThrow()
    const endless = wire(Array.from({ length: 200 }, () => 'x'.repeat(100_000)))
    await expect(new Lines(endless).next()).rejects.toThrow()
  })

  test('knows what the large providers need', () => {
    expect(providerOf('a@gmail.com')).toMatchObject({ server: 'imap.gmail.com', needs: 'app' })
    expect(providerOf('a@outlook.com')).toMatchObject({ isClosed: true })
    expect(providerOf('a@mail.example')).toBeUndefined()
  })
})

describe('strange emails', () => {
  test('keep their text, whatever stands around it', () => {
    const page = '<html><body><p>The letter.</p></body></html>'
    const all = '<p>Beware!</p><p>The letter.</p><p>Leave the list</p>'
    expect(readDesign(`<p>Beware!</p>${page}<p>Leave the list</p>`).html).toBe(all)
    expect(readDesign(`<meta charset="utf-8"><style>p{}</style>${page}`).html).toBe(
      '<p>The letter.</p>',
    )
    const link = '<a href="https://a.example/" style="color:red;mso-hide:all">Read</a>'
    expect(readDesign(link).html).toContain('Read')
    const button = '<a href="https://a.example/"><button>Read</button></a>'
    expect(readDesign(`Hi<form action="x"><p>The letter.</p>${button}</form>`).html).toBe(
      '<p>Hi</p><p>The letter.</p><p><a href="https://a.example/">Read</a></p>',
    )
  })

  test('tell nobody that they were opened', () => {
    const { html } = readDesign(`<img src="https://t.example/a" style="width:0;height:0">
      <iframe src="https://t.example/b"></iframe><video src="https://t.example/c"></video>Hi`)
    expect(html).toMatch(/^<p>\s*Hi<\/p>$/)
    const many = `${'<b></b>'.repeat(60_000)}<img src="https://t.example/d">Hi`
    expect(readDesign(many).html).toBe('<p>Hi</p>')
  })

  test('have a signature only at the end, and lines that go on', () => {
    expect(readPlain('One\n\n-- \nJo\n\n-----\n\nTwo\n\n-- \nAl\nPhone')).toBe(
      '<p>One</p><p>-- <br>Jo</p><p>Two</p>',
    )
    expect(unfold('It goes \r\non.\r\n-- \r\nJo', false)).toBe('It goes on.\n-- \nJo')
    expect(unfold('> a \n> b\nhttps://a.example/x \ny', true)).toBe('> ab\nhttps://a.example/xy')
  })

  test('can hold other emails', () => {
    const inner = (subject: string) =>
      `("MESSAGE" "RFC822" NIL NIL NIL "7BIT" 99 (NIL "${subject}" NIL NIL NIL NIL NIL NIL NIL NIL) ("TEXT" "PLAIN" NIL NIL NIL "7BIT" 9 1) 5)`
    const [token] = readTokens([`((${inner('First')}${inner('Second')} "DIGEST") "MIXED")`])
    const { texts } = contentsOf(readStructure(token))
    expect(texts.map(({ path, subject }) => [path, subject])).toEqual([
      ['1.1.1', 'First'],
      ['1.2.1', 'Second'],
    ])
  })
})

describe('strange servers', () => {
  const host = (says: (command: string) => string[]) => {
    const waiting = ['* OK Hello.\r\n']
    let isClosed = false
    const openMail: Host['openMail'] = async () => ({
      send: async (text) => {
        waiting.push(...says(text.trim()))
      },
      receive: async () => {
        while (waiting.length === 0 && !isClosed)
          await new Promise((resolve) => setTimeout(resolve, 1000))
        return new TextEncoder().encode(isClosed ? '' : waiting.shift())
      },
      close: () => {
        isClosed = true
      },
    })
    return { kind: 'server', fetch, openMail } as Host
  }
  const account = { id: 'a', address: 'me@x.example', host: 'x.example', port: 993, user: 'me' }
  const agree = (text: string) => [`${text.split(' ')[0]} OK\r\n`]

  test('never get the password on the screen', async () => {
    for (const password of ['plain', 'say "hi" \\o/', 'Grüße1']) {
      const told: string[] = []
      const world = host((text) => {
        told.push(text)
        if (text.includes('CAPABILITY')) return agree(text)
        if (/\{\d+\}$/.test(text)) return ['+ Go on\r\n']
        return [`a2 BAD Error in ${told.slice(1).join(' ')}\r\n`]
      })
      const { message } = await open(world, { ...account, password }).catch((error) => error)
      expect(message).toContain('…')
      expect(message).not.toMatch(/plain|hi|Gr/)
    }
  })

  test('cannot keep anyone waiting for ever', async () => {
    vi.useFakeTimers()
    const drip = (text: string) =>
      text.includes('LIST') ? Array(5000).fill('* OK Still searching\r\n') : agree(text)
    const slow = host(drip)
    const { openMail } = slow
    slow.openMail = async (server) => {
      const wire = (await openMail?.(server)) as Wire
      const receive = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5000))
        return wire.receive()
      }
      return { ...wire, receive }
    }
    const post = openPost(slow, Date.now)
    const visit = () => post.use('me', { ...account, password: 'x' }, (box) => box.folders())
    const both = Promise.allSettled([visit(), visit()])
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    vi.useRealTimers()
    expect((await both).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
  })

  test('never speak to people like to programmers when they break off', async () => {
    const world = host(agree)
    const { openMail } = world
    world.openMail = async (server) => {
      const wire = (await openMail?.(server)) as Wire
      let isOver = false
      return {
        ...wire,
        send: async (text) => {
          isOver = text.includes('LIST')
          await wire.send(text)
        },
        receive: () => (isOver ? Promise.reject(new Error('close_notify')) : wire.receive()),
      }
    }
    const visit = withMailbox(world, { ...account, password: 'x' }, (box) => box.folders())
    await expect(visit).rejects.toThrow('The connection to the mail server broke off.')
  })

  test('can say in several ways that they found nothing', async () => {
    const odd = host((text) => [
      ...(text.includes('SEARCH') ? ['* SEARCH \r\n'] : []),
      ...agree(text),
    ])
    const mailbox = await open(odd, { ...account, password: 'x' })
    expect(await mailbox.since(1)).toEqual([])
    expect(await mailbox.find({ from: ['a'], subject: [] })).toEqual([])
  })

  test('cannot fill the memory or stop everything else', async () => {
    const lines = '* OK\r\n'.repeat(400_000)
    const endless = host((text) => (text.includes('LIST') ? [lines] : agree(text)))
    const mailbox = await open(endless, { ...account, password: 'x' })
    await expect(mailbox.folders()).rejects.toThrow(/more than a mailbox/)
    const begin = performance.now()
    folderName('&'.repeat(300_000))
    decode(new Uint8Array(1), `${'*'.repeat(300_000)}\n`)
    serversIn(`${'<incomingServer '.repeat(9000)}${'type="imap" '.repeat(9000)}`, 'x.example')
    expect(performance.now() - begin).toBeLessThan(1000)
  })
})
