// Measures how complex the code is (part of pnpm check) and how large the apps are (pnpm measure).
// Whatever is above its limit fails, here and on GitHub. docs/quality.md explains the numbers.
//
// node scripts/measure.ts code web android linux windows mac     only what is named, and the apps have to be built
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

/** In kB. Raise one only on purpose, and say in the commit what people get for the additional size. */
const sizes = {
  webStart: 182,
  webAll: 4_800,
  apk: 10_400,
  deb: 8_700,
  appImage: 95_000,
  exe: 7_800,
  dmg: 17_200,
}

/** Limits that biome.json sets for every file. */
const limits = [
  'complexity/noExcessiveCognitiveComplexity',
  'complexity/noExcessiveLinesPerFunction',
  'style/noExcessiveLinesPerFile',
  'suspicious/noImportCycles',
]

interface Row {
  name: string
  now: string
  limit?: string
  isTooMuch?: boolean
  /** The places to look at when it is too much. */
  places?: string[]
}

const web = 'apps/web/dist'
const apk = 'apps/desktop/src-tauri/gen/android/app/build/outputs/apk/universal/release'
const built = 'apps/desktop/src-tauri/target'
const linux = `${built}/release/bundle`

const parts: Record<string, () => Row[]> = {
  code: () => [
    count('Lines, engine', linesIn('packages/core')),
    count('Lines, web app', linesIn('apps/web')),
    count('Lines, logic of the screens', linesIn('packages/app', 'packages/themes')),
    count('Lines, server, Linux and Android', linesIn('apps/server', 'apps/desktop')),
    hidden(),
    duplicated(),
    count(
      'Packages in pnpm-lock.yaml',
      // From the last "---" on. Before it, pnpm lists itself.
      matches('pnpm-lock.yaml', /^ {2}\S.*:\n {4}resolution:(?![\s\S]*^---$)/gm),
    ),
    count(
      'Packages in Cargo.lock',
      matches('apps/desktop/src-tauri/Cargo.lock', /^\[\[package\]\]/gm),
    ),
  ],
  web() {
    // What the browser has to load before it can show anything. The rest follows when it is needed.
    const page = read(`${web}/index.html`)
    const start = [...page.matchAll(/"\.\/(assets\/[^"]+\.(?:js|css))"/g)].map(([, file]) => file)
    if (start.length < 2) throw new Error(`${web}/index.html loads no script or no style.`)
    return [
      size(
        'Web app, to start (compressed)',
        packed(['index.html', ...start].map((file) => `${web}/${file}`)),
        sizes.webStart,
      ),
      size('Web app, all files', bytes(filesIn(web)), sizes.webAll),
    ]
  },
  android: () => [size('Android app, .apk', bytes(filesIn(apk, '.apk')), sizes.apk)],
  linux: () => [
    size('Linux app, .deb', bytes(filesIn(`${linux}/deb`, '.deb')), sizes.deb),
    size('Linux app, .AppImage', bytes(filesIn(`${linux}/appimage`, '.AppImage')), sizes.appImage),
  ],
  windows: () => [
    size('Windows app, .exe', bytes(filesIn(`${built}/release/bundle/nsis`, '.exe')), sizes.exe),
  ],
  mac: () => [
    size(
      'Mac app, .dmg',
      bytes(filesIn(`${built}/universal-apple-darwin/release/bundle/dmg`, '.dmg')),
      sizes.dmg,
    ),
  ],
}

function read(file: string) {
  return readFileSync(file, 'utf8')
}

function bytes(files: string[]) {
  return files.reduce((all, file) => all + statSync(file).size, 0)
}

function packed(files: string[]) {
  return files.reduce((all, file) => all + gzipSync(readFileSync(file)).length, 0)
}

/** Everything in a folder and below, or only the packages with this end that are directly in it. */
function filesIn(folder: string, end = '') {
  const files = readdirSync(folder, { recursive: !end, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(end))
    .map((entry) => join(entry.parentPath, entry.name))
  if (files.length === 0) throw new Error(`There is no ${end || 'file'} in ${folder}.`)
  return files
}

function run(program: string, ...args: string[]) {
  const answer = spawnSync(program, args, { encoding: 'utf8', maxBuffer: 2 ** 28 })
  if (!answer.stdout) throw new Error(`${program}: ${answer.error?.message ?? answer.stderr}`)
  return answer.stdout
}

function size(name: string, now: number, limit: number): Row {
  const text = (kb: number) => (kb < 1000 ? `${Math.round(kb)} kB` : `${(kb / 1000).toFixed(2)} MB`)
  return { name, now: text(now / 1000), limit: text(limit), isTooMuch: now / 1000 > limit }
}

function count(name: string, now: number, limit?: number): Row {
  const isTooMuch = limit !== undefined && now > limit
  return { name, now: now.toLocaleString('en'), limit: limit?.toLocaleString('en'), isTooMuch }
}

function matches(file: string, pattern: RegExp) {
  return read(file).match(pattern)?.length ?? 0
}

/** Everything written by hand, except tests. */
function sources(...folders: string[]) {
  return run('git', 'ls-files', ...folders)
    .split('\n')
    .filter(
      (file) =>
        /\.([cm]?[jt]sx?|css|html|rs|kts?)$/.test(file) && !/\/(test|buildSrc)\//.test(file),
    )
    .filter((file) => existsSync(file))
}

/** Lines that are not empty. */
function linesIn(...folders: string[]) {
  return sources(...folders).reduce((all, file) => all + matches(file, /^.*\S/gm), 0)
}

/** Biome refuses what is above a limit, except where a comment tells it not to look. */
function hidden(): Row {
  // A comment can name the rule, its group or everything.
  const comments = limits
    .map((rule) => rule.split('/'))
    .map(([group, name]) => new RegExp(`biome-ignore\\S* lint(/${group}(/${name})?)?[:(\\s]`))
  const places = sources('apps', 'packages').filter((file) =>
    comments.some((comment) => comment.test(read(file))),
  )
  return { ...count('Limits switched off by a comment', places.length, 0), places }
}

function duplicated(): Row {
  const { threshold } = JSON.parse(read('.jscpd.json')) as { threshold: number }
  const report = run('node_modules/.bin/jscpd', '--reporters', 'silent')
  const [, share] = /\((\d+(?:\.\d+)?)%\) duplicated lines/.exec(report) ?? []
  if (!share) throw new Error('jscpd did not say how much is duplicated.')
  const isTooMuch = Number(share) > threshold
  const places = isTooMuch ? [run('node_modules/.bin/jscpd').trim()] : []
  return { name: 'Duplicated lines', now: `${share} %`, limit: `${threshold} %`, isTooMuch, places }
}

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const names = process.argv.slice(2)
const unknown = names.filter((name) => !parts[name])
if (names.length === 0 || unknown.length > 0)
  throw new Error(`Name what to measure: ${Object.keys(parts).join(', ')}.`)

const rows = names.flatMap((name) => parts[name]?.() ?? [])
const table = [
  '| | Now | Limit |',
  '| --- | ---: | ---: |',
  ...rows.map(
    ({ name, now, limit = '', isTooMuch }) =>
      `| ${name} | ${now} | ${limit}${isTooMuch ? ' ❌' : ''} |`,
  ),
].join('\n')
console.log(table)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`)

const tooMuch = rows.filter(({ isTooMuch }) => isTooMuch)
for (const { name, places = [] } of tooMuch)
  console.error([`\nAbove the limit: ${name}`, ...places].join('\n  '))
if (tooMuch.length > 0) {
  console.error('\ndocs/quality.md says what to do.')
  process.exitCode = 1
}
