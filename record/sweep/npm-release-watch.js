// What .github/workflows/npm-release-watch.yml sweeps, and the openrewrite/rewrite edit it opens a PR with.
//
// detect: the stable npm releases (7 and later) published after the newest release a `releases` file names, as JSON:
//   { covered, patches: [{ release, predecessor }], others: [release] }
// A patch is a release whose predecessor on the release line (npm-extend-releases.js's) is of the same minor; the
// sweep replays it beside that predecessor. Anything else is a new minor or major, which needs the full export.
// --version names releases instead, comma-separated, published before or after: 10.9.10,10.9.11, which a range of
// the export names (10.8.0 - 12.2.3) though no sweep ran them.
//
// rewrite: adds releases to rewrite-javascript's npm-releases.txt, widens NpmReleases.PROVEN where one is past its end,
// and pins lockFixturesCommit, as openrewrite/rewrite#10459 did by hand.
//
// Usage: node npm-release-watch.js detect --fixtures <lock/npm> --packument <npm packument.json> [--version <v>]
//        node npm-release-watch.js rewrite --rewrite <rewrite clone> --releases 12.2.4,11.21.4 --fixtures-commit <sha>
const fs = require('fs')
const path = require('path')
const { cmp } = require('./npm-cell')

const arg = name => {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}
const STABLE = /^\d+\.\d+\.\d+$/

const releasesFiles = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) releasesFiles(p, out)
    else if (e.name === 'releases') out.push(p)
  }
  return out
}

const detect = () => {
  const doc = JSON.parse(fs.readFileSync(arg('packument'), 'utf8'))
  const line = Object.keys(doc.versions).filter(v => STABLE.test(v) && Number(v.split('.')[0]) >= 7).sort(cmp)
  const named = new Set()
  for (const file of releasesFiles(path.resolve(arg('fixtures')))) {
    for (const v of fs.readFileSync(file, 'utf8').match(/\d+\.\d+\.\d+/g) || []) named.add(v)
  }
  // Ranges name only their ends, so "covered" is by publish time: npm ships its maintained lines together, and the
  // newest patch of each line a sweep ran is often inside a range, never named.
  const covered = [...named].filter(v => doc.time[v]).sort((a, b) => Date.parse(doc.time[a]) - Date.parse(doc.time[b]))
    .pop()
  const versions = arg('version') ? arg('version').split(',').map(v => v.trim()).filter(Boolean).sort(cmp) : null
  for (const v of versions || []) {
    if (!line.includes(v)) {
      console.error(`${v} is no stable npm release from 7`)
      process.exit(1)
    }
  }
  const fresh = versions || line
    .filter(v => !named.has(v) && Date.parse(doc.time[v]) > Date.parse(doc.time[covered]))
  const patches = []
  const others = []
  for (const release of fresh) {
    const predecessor = line[line.indexOf(release) - 1]
    const sameMinor = predecessor && predecessor.split('.').slice(0, 2).join() === release.split('.').slice(0, 2).join()
    if (sameMinor) patches.push({ release, predecessor })
    else others.push(release)
  }
  console.log(JSON.stringify({ covered, patches, others }))
}

const rewrite = () => {
  const root = path.resolve(arg('rewrite'))
  const js = path.join(root, 'rewrite-javascript')
  const list = path.join(js, 'src/main/resources/org/openrewrite/javascript/internal/lock/npm/npm-releases.txt')
  const releases = new Set(fs.readFileSync(list, 'utf8').split(/\s+/).filter(Boolean))
  const added = arg('releases').split(',')
  for (const r of added) releases.add(r)
  fs.writeFileSync(list, [...releases].sort(cmp).join('\n') + '\n')

  const java = path.join(js, 'src/main/java/org/openrewrite/javascript/internal/lock/npm/NpmReleases.java')
  const src = fs.readFileSync(java, 'utf8')
  const proven = /(PROVEN = ")(\d+\.\d+\.\d+) - (\d+\.\d+\.\d+)(")/
  const [, , first, last] = src.match(proven)
  const newest = added.reduce((a, b) => cmp(a, b) > 0 ? a : b, last)
  fs.writeFileSync(java, src.replace(proven, `$1${first} - ${newest}$4`))

  const gradle = path.join(js, 'build.gradle.kts')
  fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8')
    .replace(/(val lockFixturesCommit = ")[0-9a-f]{40}(")/, `$1${arg('fixtures-commit')}$2`))
  console.log(`npm-releases.txt + ${added.join(', ')}; PROVEN ${first} - ${newest}`)
}

;({ detect, rewrite })[process.argv[2]]()
