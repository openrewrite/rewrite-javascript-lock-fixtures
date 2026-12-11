// Carves a window of releases an --add-only export placed out of the ranges an earlier export wrote. A range of that
// export ran over the releases its sweep held, and node-semver reads it over every release published since: a range
// ending at 12.12.1 names 11.28.7, though no sweep ran 11.28.7 when it was written. Where the add-only export placed a
// window release in another outcome of a scenario (a release/<first>/ that writes something else), or left it out
// (an unstable cell, a cell the control does not reproduce), the earlier ranges must not name it.
//
// For each scenario that has a releases file, a window release is owned by the outcome directory (the scenario, or one
// of its release/<first>/) whose lines the add-only export added name it. Every line that was there before the export
// is rewritten to leave out the window releases that directory does not own, as runs over the release line, one a
// line ("11.0.0 - 11.28.6", "12.0.0 - 12.12.1"). A line that leaves out nothing stays as it is. A line the export
// added is dropped where the other lines of its file name every release it names, and kept as it is otherwise.
//
// Usage: node pnpm-carve-window.js --fixtures <lock/pnpm after the export> --before <lock/pnpm before it>
//          --release-line <pnpm-releases.txt> --window 11.28.7,11.29.1 [--dry]
// --window names the window's first and last release; it is every release of the release line between them.
const fs = require('fs')
const path = require('path')

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}
const FIXTURES = path.resolve(arg('fixtures'))
const BEFORE = path.resolve(arg('before'))
const DRY = process.argv.includes('--dry')

const parse = (v) => v.split('.').map(Number)
const cmp = (a, b) => {
  const [x, y] = [parse(a), parse(b)]
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}
const line = fs.readFileSync(arg('release-line'), 'utf8').split('\n').filter(Boolean).sort(cmp)
const [first, last] = arg('window').split(',')
const window = line.filter(v => cmp(v, first) >= 0 && cmp(v, last) <= 0)
if (window.length === 0) throw new Error(`no release of the release line from ${first} to ${last}`)

const covers = (rangeLine, v) => {
  const m = rangeLine.match(/^(\S+) - (\S+)$/)
  if (m) return cmp(v, m[1]) >= 0 && cmp(v, m[2]) <= 0
  if (/^\d+\.\d+\.\d+$/.test(rangeLine)) return rangeLine === v
  throw new Error(`a releases line this script does not read: ${rangeLine}`)
}
const linesOf = (file) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []

// the line's releases of the release line, less `left`, as runs of the release line
const carve = (rangeLine, left) => {
  const kept = line.filter(v => covers(rangeLine, v))
  const runs = []
  let run = null
  for (const v of line) {
    if (kept.includes(v) && !left.has(v)) {
      run = run ?? [v, v]
      run[1] = v
    } else if (run) {
      runs.push(run)
      run = null
    }
  }
  if (run) runs.push(run)
  return runs.map(([a, b]) => a === b ? a : `${a} - ${b}`)
}

let scenarios = 0
let carved = 0
for (const name of fs.readdirSync(FIXTURES).sort()) {
  const dir = path.join(FIXTURES, name)
  if (!fs.existsSync(path.join(dir, 'releases'))) continue
  scenarios++
  const releaseDir = path.join(dir, 'release')
  const outcomes = ['', ...(fs.existsSync(releaseDir) ? fs.readdirSync(releaseDir).sort().map(d => `release/${d}`) : [])]
  const lines = {}
  const added = {}
  for (const outcome of outcomes) {
    const after = linesOf(path.join(dir, outcome, 'releases'))
    const before = new Set(linesOf(path.join(BEFORE, name, outcome, 'releases')))
    lines[outcome] = after
    added[outcome] = after.filter(l => !before.has(l))
  }
  const owner = {}
  for (const v of window) {
    owner[v] = outcomes.find(o => added[o].some(l => covers(l, v)))
  }
  for (const outcome of outcomes) {
    const left = new Set(window.filter(v => owner[v] !== outcome))
    const rewritten = []
    let changed = false
    for (const l of lines[outcome]) {
      if (added[outcome].includes(l) || ![...left].some(v => covers(l, v))) {
        rewritten.push(l)
        continue
      }
      changed = true
      rewritten.push(...carve(l, left))
    }
    // a line the export added that the lines before it already cover names its releases twice
    for (const l of added[outcome]) {
      const others = rewritten.filter(o => o !== l)
      if (line.filter(v => covers(l, v)).every(v => others.some(o => covers(o, v)))) {
        rewritten.splice(rewritten.indexOf(l), 1)
        changed = true
      }
    }
    if (!changed) continue
    carved++
    console.log(`${name}/${outcome || '.'}: ${lines[outcome].join(', ')} -> ${rewritten.join(', ')}`)
    if (!DRY) fs.writeFileSync(path.join(dir, outcome, 'releases'), rewritten.join('\n') + '\n')
  }
}
console.log(`${scenarios} scenarios, ${carved} releases files carved, window ${window.join(', ')}`)
