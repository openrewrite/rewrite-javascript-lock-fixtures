// Records how a pnpm release writes pnpm-workspace.yaml: every case of lock/catalogs/pnpm-writes/10.34.6 and
// lock/upgrade-transitive/pnpm-writes/10.34.6 (config-set, key or overrides, workspace-before) run again by that
// release, written to lock/<family>/pnpm-writes/<release>/<case>/ with its workspace and recorded-with.
//
// Usage: node record/record-pnpm-writes.js <release> <pnpm binary> <json|toggle> [js-yaml module path]
//
// json:   pnpm config set --location=project --json <key> <config-set>, as the 10.34.6 cases were recorded (from
//         10.15.0, which reads --json).
// toggle: for a release without --json (10.7.0 to 10.14.x): the file holds the manifest config set would leave,
//         dumped by @zkochan/js-yaml (which pnpm's js-yaml reads back as the same object), and pnpm writes it anew by
//         config set and config delete of a setting the manifest does not hold. A case whose value is already in
//         place keeps its file, which pnpm leaves too. 10.20.0 writes every case the same both ways.
//
// The release runs directly (no corepack), in a project whose package.json names it, with HOME in a scratch dir.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const [release, pnpm, mode, jsYamlPath] = process.argv.slice(2)
if (!release || !pnpm || !['json', 'toggle'].includes(mode)) {
  console.error('usage: node record/record-pnpm-writes.js <release> <pnpm binary> <json|toggle> [js-yaml path]')
  process.exit(2)
}
const yaml = mode === 'toggle' ? require(jsYamlPath ?? '@zkochan/js-yaml') : null
const lock = path.join(__dirname, '..', 'lock')
const families = [
  ['catalogs/pnpm-writes', null],
  ['upgrade-transitive/pnpm-writes', 'overrides'],
]
const TOGGLED = 'stateDir'

function run (dir, home, args) {
  execFileSync(pnpm, args, {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

const stamp = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
for (const [family, fixedKey] of families) {
  const from = path.join(lock, family, '10.34.6')
  for (const name of fs.readdirSync(from).sort()) {
    const src = path.join(from, name)
    const out = path.join(lock, family, release, name)
    fs.mkdirSync(out, { recursive: true })
    for (const f of ['config-set', 'edit', 'key', 'workspace-before']) {
      if (fs.existsSync(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(out, f))
    }
    const key = fixedKey ?? fs.readFileSync(path.join(src, 'key'), 'utf8').trim()
    const value = fs.readFileSync(path.join(src, 'config-set'), 'utf8')
    const beforePath = path.join(src, 'workspace-before')
    const before = fs.existsSync(beforePath) ? fs.readFileSync(beforePath, 'utf8') : null
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pnpm-writes-'))
    const dir = path.join(work, 'p')
    const home = path.join(work, 'home')
    fs.mkdirSync(dir)
    fs.mkdirSync(home)
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p', packageManager: `pnpm@${release}` }))
    const workspace = path.join(dir, 'pnpm-workspace.yaml')
    try {
      if (mode === 'json') {
        if (before != null) fs.writeFileSync(workspace, before)
        run(dir, home, ['config', 'set', '--location=project', '--json', key, value])
      } else {
        const manifest = (before != null ? yaml.load(before) : null) ?? {}
        const parsed = JSON.parse(value)
        if (before != null && JSON.stringify(manifest[key]) === JSON.stringify(parsed)) {
          fs.writeFileSync(workspace, before)
        } else {
          manifest[key] = parsed
          if (TOGGLED in manifest) throw new Error(`the manifest holds ${TOGGLED}`)
          fs.writeFileSync(workspace, yaml.dump(manifest, { noRefs: true, lineWidth: -1 }))
          run(dir, home, ['config', 'set', '--location=project', TOGGLED, 'toggled'])
          run(dir, home, ['config', 'delete', '--location=project', TOGGLED])
        }
      }
      fs.copyFileSync(workspace, path.join(out, 'workspace'))
    } catch (e) {
      fs.writeFileSync(path.join(out, 'error'), String(e.stderr ?? e.message))
    }
    fs.writeFileSync(path.join(out, 'recorded-with'), `pnpm ${release} run directly (${mode === 'json'
      ? 'config set --location=project --json'
      : `config set and delete of ${TOGGLED} over the manifest config set leaves`}), ${stamp}\n`)
    fs.rmSync(work, { recursive: true, force: true })
  }
}
