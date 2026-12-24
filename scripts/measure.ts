// Measures how complex the code is (part of pnpm check) and how large the apps are (pnpm measure).
// Whatever is above its limit fails, here and on GitHub. docs/quality.md explains the numbers.
//
// node scripts/measure.ts code web phone android linux     only what is named, and the apps have to be built
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

/** In kB. Raise one only on purpose, and say in the commit what people get for the additional size. */
const sizes = {
  webStart: 250,
  webAll: 5_300,
  phoneCode: 1_100,
  phonePictures: 1_250,
  apk: 32_000,
  deb: 9_500,
  appImage: 95_000,
}

/**
 * The linter refuses anything new above its limits. What was there before, on 24 December 2026, is in files that
 * biome.json lists as exceptions. These numbers watch over them: how many there are, and the worst of them.
 */
const known: Known[] = [
  {
    rule: 'complexity/noExcessiveCognitiveComplexity',
    name: 'Functions above complexity 25',
    limit: 16,
    worst: { name: 'Highest complexity', limit: 50 },
  },
  {
    rule: 'complexity/noExcessiveLinesPerFunction',
    name: 'Functions above 100 lines',
    limit: 12,
    worst: { name: 'Longest function', limit: 220 },
  },
  {
    rule: 'style/noExcessiveLinesPerFile',
    name: 'Files above 600 lines',
    limit: 4,
    worst: { name: 'Longest file', limit: 1_100 },
  },
  { rule: 'suspicious/noImportCycles', name: 'Imports in a circle', limit: 2 },
]

interface Known {
  rule: string
  name: string
  limit: number
  worst?: { name: string; limit: number }
}

interface Row {
  name: string
  now: string
  limit?: string
  isTooMuch?: boolean
  /** An exception went away, so the limit can follow. */
  canSink?: boolean
  /** The places to look at when it is too much. */
  places?: string[]
}

interface Finding {
  category: string
  message: string
  location: { path: string; start: { line: number } }
}

const web = 'apps/web/dist'
const phone = 'apps/phone/dist'
const apk = 'apps/phone/android/app/build/outputs/apk/release'
const linux = 'apps/desktop/src-tauri/target/release/bundle'

const parts: Record<string, () => Row[]> = {
  code: () => [
    count('Lines, engine', linesIn('packages/core')),
    count('Lines, web app', linesIn('apps/web')),
    count('Lines, phone app', linesIn('apps/phone')),
    count('Lines, shared by both', linesIn('packages/app', 'packages/themes')),
    count('Lines, server and desktop', linesIn('apps/server', 'apps/desktop')),
    ...exceptions(),
    duplicated(),
    count('Packages in pnpm-lock.yaml', matches('pnpm-lock.yaml', /^ {2}\S.*:\n {4}resolution:/gm)),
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
  phone: () => [
    size('Phone app, code (compressed)', packed([`${phone}/main.lynx.bundle`]), sizes.phoneCode),
    size('Phone app, pictures', bytes(filesIn(`${phone}/static`)), sizes.phonePictures),
  ],
  android: () => [size('Android app, .apk', bytes(filesIn(apk, '.apk')), sizes.apk)],
  linux: () => [
    size('Linux app, .deb', bytes(filesIn(`${linux}/deb`, '.deb')), sizes.deb),
    size('Linux app, .AppImage', bytes(filesIn(`${linux}/appimage`, '.AppImage')), sizes.appImage),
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
      (file) => /\.([cm]?[jt]sx?|css|html|rs|kts?)$/.test(file) && !/\/(test|gen)\//.test(file),
    )
    .filter((file) => existsSync(file))
}

/** Lines that are not empty. */
function linesIn(...folders: string[]) {
  return sources(...folders).reduce((all, file) => all + matches(file, /^.*\S/gm), 0)
}

/** What is above a limit of the linter in the files where biome.json allows it, and where a comment hides it. */
function exceptions(): Row[] {
  const report = run(
    'node_modules/.bin/biome',
    'lint',
    ...known.map(({ rule }) => `--only=${rule}`),
    '--reporter=json',
    '--max-diagnostics=none',
  )
  const found = (JSON.parse(report) as { diagnostics: Finding[] }).diagnostics
    .filter(({ location }) => !/(^|\/)(test|e2e)\//.test(location.path))
    .map(({ category, message, location }) => ({
      rule: category.replace('lint/', ''),
      value: Number(/\d+/.exec(message)?.[0]),
      place: `${location.path}:${location.start.line} ${message}`,
    }))
  // A comment can name the rule, its group or everything.
  const comments = known
    .map(({ rule }) => rule.split('/'))
    .map(([group, name]) => new RegExp(`biome-ignore\\S* lint(/${group}(/${name})?)?[:(\\s]`))
  const hidden = sources('apps', 'packages').filter((file) =>
    comments.some((comment) => comment.test(read(file))),
  )
  const rows = known.flatMap(({ rule, name, limit, worst }) => {
    const all = found.filter((one) => one.rule === rule).sort((a, b) => b.value - a.value)
    const places = all.map(({ place }) => place)
    const row = { ...count(name, all.length, limit), canSink: all.length < limit, places }
    const top = all[0]?.value ?? 0
    if (!worst) return [row]
    if (Number.isNaN(top)) throw new Error(`Biome gave no number for ${rule}.`)
    return [row, { ...count(worst.name, top, worst.limit), places: places.slice(0, 1) }]
  })
  return [
    ...rows,
    { ...count('Limits switched off by a comment', hidden.length, 0), places: hidden },
  ]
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
  ...rows.map(({ name, now, limit = '', isTooMuch, canSink }) => {
    const note = isTooMuch ? ' ❌' : canSink ? ' ↓ can be lower now' : ''
    return `| ${name} | ${now} | ${limit}${note} |`
  }),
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
