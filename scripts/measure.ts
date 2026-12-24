// Measures how large the apps are and how complex the code is: pnpm measure
// Whatever is above its limit fails, here and on GitHub. docs/quality.md explains the numbers.
//
// node scripts/measure.ts code web phone android linux     only what is named, and the apps have to be built
import { spawnSync } from 'node:child_process'
import { appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs'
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
 * biome.json lists as exceptions. These numbers watch over them and only ever go down.
 */
const known = {
  complex: { name: 'Functions above complexity 25', limit: 18 },
  long: { name: 'Functions above 100 lines', limit: 14 },
  files: { name: 'Files above 600 lines', limit: 9 },
  circles: { name: 'Imports in a circle', limit: 8 },
}
const highestComplexity = 50

const rules: Record<string, keyof typeof known> = {
  'complexity/noExcessiveCognitiveComplexity': 'complex',
  'complexity/noExcessiveLinesPerFunction': 'long',
  'style/noExcessiveLinesPerFile': 'files',
  'suspicious/noImportCycles': 'circles',
}

interface Row {
  name: string
  now: string
  limit?: string
  isTooMuch?: boolean
  /** An exception went away, so the limit can follow. */
  canSink?: boolean
}

interface Finding {
  category: string
  message: string
  location: { path: string }
}

const web = 'apps/web/dist'
const phone = 'apps/phone/dist'
const apk = 'apps/phone/android/app/build/outputs/apk/release'
const linux = 'apps/desktop/src-tauri/target/release/bundle'

const parts: Record<string, () => Row[]> = {
  code() {
    const found = findings()
    const complexity = found.complex.map(({ message }) => Number(/\d+/.exec(message)?.[0]))
    if (complexity.some(Number.isNaN))
      throw new Error('Biome did not say how complex a function is.')
    return [
      ...Object.entries({
        'Lines, engine': ['packages/core/'],
        'Lines, web app': ['apps/web/'],
        'Lines, phone app': ['apps/phone/'],
        'Lines, shared by both': ['packages/app/', 'packages/themes/'],
        'Lines, server and desktop': ['apps/server/', 'apps/desktop/'],
      }).map(([name, folders]) => count(name, linesIn(folders))),
      count('Highest complexity of a function', Math.max(0, ...complexity), highestComplexity),
      ...Object.entries(known).map(([key, { name, limit }]) => {
        const now = found[key as keyof typeof known].length
        return { ...count(name, now, limit), canSink: now < limit }
      }),
      duplicated(),
      count(
        'Packages in pnpm-lock.yaml',
        entries('pnpm-lock.yaml', /^ {2}\S.*:\n {4}resolution:/gm),
      ),
      count(
        'Packages in Cargo.lock',
        entries('apps/desktop/src-tauri/Cargo.lock', /^\[\[package\]\]/gm),
      ),
    ]
  },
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

function entries(file: string, pattern: RegExp) {
  return read(file).match(pattern)?.length ?? 0
}

/** Lines that are not empty, in everything written by hand except tests. */
function linesIn(folders: string[]) {
  return run('git', 'ls-files', ...folders)
    .split('\n')
    .filter(
      (file) => /\.([cm]?[jt]sx?|css|html|rs|kts?)$/.test(file) && !/\/(test|gen)\//.test(file),
    )
    .reduce((all, file) => all + entries(file, /^.*\S/gm), 0)
}

/** Everything above a limit of the linter, also in the files where biome.json allows it. */
function findings() {
  const only = Object.keys(rules).map((rule) => `--only=${rule}`)
  const report = run(
    'node_modules/.bin/biome',
    'lint',
    ...only,
    '--reporter=json',
    '--max-diagnostics=none',
  )
  const found: Record<keyof typeof known, Finding[]> = {
    complex: [],
    long: [],
    files: [],
    circles: [],
  }
  for (const finding of (JSON.parse(report) as { diagnostics: Finding[] }).diagnostics) {
    const key = rules[finding.category.replace('lint/', '')]
    if (key && !finding.location.path.includes('/test/')) found[key].push(finding)
  }
  return found
}

function duplicated(): Row {
  const { threshold } = JSON.parse(read('.jscpd.json')) as { threshold: number }
  const report = run('node_modules/.bin/jscpd', '--reporters', 'silent')
  const [, share] = /\((\d+(?:\.\d+)?)%\) duplicated lines/.exec(report) ?? []
  if (!share) throw new Error('jscpd did not say how much is duplicated.')
  const isTooMuch = Number(share) > threshold
  return { name: 'Duplicated lines', now: `${share} %`, limit: `${threshold} %`, isTooMuch }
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
if (tooMuch.length > 0) {
  console.error(`\nAbove the limit: ${tooMuch.map(({ name }) => name).join(', ')}.`)
  console.error('docs/quality.md says what to do.')
  process.exitCode = 1
}
