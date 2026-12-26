// Only for a test in the emulator: chooses the theme Altitude with and without its website.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { published } from '../apps/web/pictures.ts'
import { adb, apps, ask, home, log, open, prepare, shell, sleep, snap, stop } from './adb.mjs'

const files = new Map([...published].map(([file, name]) => [`/themes/${name}`, file]))
const asked = []
createServer((request, answer) => {
  asked.push(request.url)
  const file = files.get(request.url)
  answer.writeHead(file ? 200 : 404)
  answer.end(file && readFileSync(`packages/themes/pictures/${file}`))
}).listen(4500, '127.0.0.1')

prepare()
log(adb(['install', '-r', 'apks/app.apk'], 120_000).trim())
log('library', shell(`ls -lR $(dirname $(pm path ${apps.app.id} | sed s/package://))`))
const run = (work) => ask('app', `(async () => { const wait = (ms) => new Promise((d) => setTimeout(d, ms)); ${work} })()`).catch((error) => `failed: ${error.message}`)
const state = async (when) => {
  log(when, await run(`await wait(800); const { theme, picture } = document.documentElement.dataset; return JSON.stringify({ theme, picture, sky: getComputedStyle(document.documentElement).getPropertyValue('--sky-photo').slice(0, 20), pictures: [...document.querySelectorAll('.scene img')].map((i) => i.src.slice(0, 30) + ' ' + i.naturalWidth), notes: document.body.innerText.match(/.*(could not be downloaded|ownload).*/g) })`), `${asked.length} requests`)
}
const press = (words) => run(`[...document.querySelectorAll('button, a')].filter((b) => /${words}/.test(b.textContent)).at(-1)?.click(); await wait(1200); return 'ok'`)
const pick = (name) => run(`[...document.querySelectorAll('fieldset label')].find((l) => l.textContent.includes('${name}'))?.click(); await wait(2500); return 'ok'`)

open('app')
await sleep(6000)
await state('first start')
await snap('1-first')
log(await press('Continue without'))
await snap('2-look', 500)
log(await pick('Altitude'))
await state('chosen without a connection')
await snap('3-without')
log(await press('Start reading'))
log(await run(`location.hash = '#/settings/appearance'; await wait(1500); return location.hash`))
log(await pick('Nord'))
await state('Nord without a connection')
await snap('4-nord')
adb(['reverse', 'tcp:4500', 'tcp:4500'])
log(await pick('Altitude'))
await state('chosen with a connection')
await snap('5-chosen')
log(await run(`location.hash = '#/'; await wait(1500); return location.hash`))
await snap('6-home')
home()
await sleep(1500)
adb(['reverse', '--remove', 'tcp:4500'])
stop('app')
await sleep(1000)
open('app')
await sleep(5000)
await state('next start without a connection')
await snap('7-next')
shell('cmd uimode night yes')
await state('dark')
await snap('8-dark')
shell('dumpsys package io.github.pyrax.flugpost | grep -i -E "extract|nativeLib|versionName"').split('\n').map((line) => log(line.trim()))
process.exit(0)
