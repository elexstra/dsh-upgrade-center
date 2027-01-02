// dsh-upgrade-center offline self-verification (runs exclusively in os.tmpdir()).
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { gzipSync } from 'node:zlib'
import { createIdleMonitor } from './lib/idle.js'
import { createUpgradeController, readDshRuntimeVersion, scanProfile, scheduleAutoChecks } from './lib/index.js'
import { readJson, readJsonSync } from './lib/json.js'
import { bumpKind, compareVersions, satisfiesRange } from './lib/semver.js'
import { createUpgradeStore } from './lib/store.js'
import { downloadAndStage, parseTar, verifyIntegrity } from './lib/tarball.js'
import * as updaterExports from './lib/updater.js'
import { applyUpdate, rollbackPackage } from './lib/updater.js'

const failures = []
let passed = 0
function check(name, condition, detail) {
  if (condition) { passed += 1; return }
  failures.push(name + (detail ? ' — ' + detail : ''))
}
function eq(name, actual, expected) {
  check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}

function buildPaxHeader(fields) {
  const parts = []
  for (const [k, v] of Object.entries(fields)) {
    const body = `${k}=${v}\n`
    let len = Buffer.byteLength(body, 'utf8') + 3
    while (true) {
      const record = `${len} ${body}`
      const actualLen = Buffer.byteLength(record, 'utf8')
      if (actualLen === len) { parts.push(Buffer.from(record, 'utf8')); break }
      len = actualLen
    }
  }
  return Buffer.concat(parts)
}

function buildUstar(entries) {
  const blocks = []
  for (const { name, content, type = '0', pax = null } of entries) {
    if (pax) {
      const paxBuf = buildPaxHeader(pax)
      const pHdr = Buffer.alloc(512, 0)
      pHdr.write('PaxHeader/entry'.slice(0, 100), 0, 'utf8')
      pHdr.write('0000644\0', 100, 'ascii')
      pHdr.write('0000000\0', 108, 'ascii')
      pHdr.write('0000000\0', 116, 'ascii')
      pHdr.write(paxBuf.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii')
      pHdr.write('00000000000\0', 136, 'ascii')
      pHdr.write('        ', 148, 'ascii')
      pHdr[156] = 'x'.charCodeAt(0)
      pHdr.write('ustar\0', 257, 'ascii')
      pHdr.write('00', 263, 'ascii')
      let pSum = 0
      for (let i = 0; i < 512; i += 1) pSum += pHdr[i]
      pHdr.write(pSum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
      blocks.push(pHdr, paxBuf)
      const pRem = paxBuf.length % 512
      if (pRem !== 0) blocks.push(Buffer.alloc(512 - pRem, 0))
    }
    const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
    const header = Buffer.alloc(512, 0)
    header.write(name.slice(0, 100), 0, 'utf8')
    header.write('0000644\0', 100, 'ascii')
    header.write('0000000\0', 108, 'ascii')
    header.write('0000000\0', 116, 'ascii')
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii')
    header.write('00000000000\0', 136, 'ascii')
    header.write('        ', 148, 'ascii')
    header[156] = type.charCodeAt(0)
    header.write('ustar\0', 257, 'ascii')
    header.write('00', 263, 'ascii')
    let sum = 0
    for (let i = 0; i < 512; i += 1) sum += header[i]
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
    blocks.push(header)
    if (data.length > 0) {
      blocks.push(data)
      const rem = data.length % 512
      if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0))
    }
  }
  blocks.push(Buffer.alloc(1024, 0))
  return Buffer.concat(blocks)
}

const root = mkdtempSync(join(tmpdir(), 'dsh-uc-verify-'))
let server = null

try {
  // 1. Semver tests
  eq('semver patch compare', compareVersions('0.6.138', '0.6.179'), -1)
  eq('semver equal', compareVersions('1.2.3', '1.2.3'), 0)
  eq('semver prerelease < release', compareVersions('0.3.0-rc.3', '0.3.0'), -1)
  eq('semver rc ordering', compareVersions('0.3.0-rc.2', '0.3.0-rc.10'), -1)
  eq('bumpKind patch', bumpKind('0.6.138', '0.6.179'), 'patch')
  eq('bumpKind minor', bumpKind('1.2.0', '1.3.0'), 'minor')
  eq('bumpKind major', bumpKind('1.9.0', '2.0.0'), 'major')
  // Major-version upgrades are eligible for automatic updates; only the other safety gates still block.
  {
    const item = { name: 'demo-pkg', status: 'outdated', kind: 'link', installed: '1.9.0', latest: '2.0.0', hasLocalPatch: false }
    const plain = updaterExports.evaluateUpdateSafety({ item, localManifest: { dependencies: {} }, remoteManifest: { dependencies: {} } })
    eq('major bump detected by safety check', plain.bump, 'major')
    eq('major bump is not blocked from auto-update', plain.autoBlockedReason, null)
    eq('major bump keeps informational majorBump flag', plain.majorBump, true)
    eq('major bump with local patch stays blocked', updaterExports.evaluateUpdateSafety({ item: { ...item, hasLocalPatch: true }, localManifest: {}, remoteManifest: {} }).autoBlockedReason, 'has-local-patch')
    eq('major bump with dependency change on non-registry stays blocked', updaterExports.evaluateUpdateSafety({ item, localManifest: { dependencies: { a: '^1.0.0' } }, remoteManifest: { dependencies: { a: '^2.0.0' } } }).autoBlockedReason, 'deps-changed')
    eq('major bump of previously failed version stays blocked', updaterExports.evaluateUpdateSafety({ item, localManifest: {}, remoteManifest: {}, failedVersions: { 'demo-pkg': { '2.0.0': { reason: 'boom' } } } }).autoBlockedReason, 'previously-failed')
    const incompatible = updaterExports.evaluateUpdateSafety({ item, localManifest: {}, remoteManifest: { engines: { node: '>=99.0.0' } } })
    check('major bump with incompatible engine stays blocked', Boolean(incompatible.incompatible) && incompatible.autoBlockedReason === 'incompatible')
    eq('major bump on registry package does not block on deps', updaterExports.evaluateUpdateSafety({ item: { ...item, kind: 'registry' }, localManifest: { dependencies: { a: '^1.0.0' } }, remoteManifest: { dependencies: { a: '^2.0.0' } } }).autoBlockedReason, null)
  }
  check('satisfiesRange node >=24', satisfiesRange('24.18.0', '>=24.0.0'))
  check('satisfiesRange || clause', satisfiesRange('24.18.0', '^22.19.0 || >=24.0.0'))
  check('satisfiesRange fails below min', !satisfiesRange('20.0.0', '>=24.0.0'))
  check('satisfiesRange prerelease blocks cross-tuple >=24 <25', !satisfiesRange('25.0.0-alpha.1', '>=24.0.0 <25.0.0'))
  check('satisfiesRange prerelease allows matching tuple in || clause', satisfiesRange('0.3.0-rc.3', '>=0.2.2-rc.1 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0'))
  // A range that declares a prerelease boundary admits prereleases inside it.
  const crossSegmentRange = '>=0.2.1-rc.2 <0.4.0-0'
  for (const version of ['0.3.0-rc.3', '0.2.2-rc.5', '0.3.9-rc.1', '0.2.1-rc.2', '0.3.10']) {
    check(`satisfiesRange admits prerelease inside declared range ${version}`, satisfiesRange(version, crossSegmentRange))
  }
  for (const version of ['0.2.1-rc.1', '0.2.0-rc.1', '0.4.0-0', '0.4.0-rc.1', '0.4.0', '0.4.1-alpha.1']) {
    check(`satisfiesRange rejects version outside declared range ${version}`, !satisfiesRange(version, crossSegmentRange))
  }
  check('satisfiesRange without prerelease boundary still rejects prerelease', !satisfiesRange('24.5.0-alpha.1', '>=24.0.0 <25.0.0'))
  // '*' and the empty range match any release but never a prerelease (npm semver).
  check("satisfiesRange '*' admits a release", satisfiesRange('1.2.3', '*'))
  check("satisfiesRange '*' rejects a prerelease", !satisfiesRange('1.2.3-rc.1', '*'))
  check("satisfiesRange '' admits a release", satisfiesRange('1.2.3', ''))
  check("satisfiesRange '' rejects a prerelease", !satisfiesRange('1.2.3-rc.1', ''))
  check('satisfiesRange whitespace-only range rejects a prerelease', !satisfiesRange('1.2.3-rc.1', '   '))
  // '||' branches stay independent: the bare '*' branch rejects prereleases, while a branch
  // that declares a prerelease boundary still admits them. (npm collapses a range containing
  // a bare '*' branch to '*', so npm answers false for 2.0.0-rc.1 here; see semver-matrix.out.txt.)
  check("satisfiesRange '* || pre-boundary' admits via the pre branch", satisfiesRange('2.0.0-rc.1', '* || >=2.0.0-rc.1'))
  check("satisfiesRange '* || pre-boundary' rejects a prerelease outside the pre branch", !satisfiesRange('1.5.0-rc.1', '* || >=2.0.0-rc.1'))
  check("satisfiesRange '* || pre-boundary' admits a release", satisfiesRange('1.5.0', '* || >=2.0.0-rc.1'))
  check("satisfiesRange '*' branch does not cancel a declared prerelease range", satisfiesRange('0.3.0-rc.3', '* || >=0.2.1-rc.2 <0.4.0-0'))

  // 1b. Runtime version source: engines.dsh describes the DSH runtime, not a desktop shell.
  {
    const shellDir = join(root, 'anchor-shell')
    mkdirSync(join(shellDir, 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true })
    writeFileSync(join(shellDir, 'package.json'), JSON.stringify({ name: 'dsh-desktop-next', version: '2.0.29-next' }))
    writeFileSync(join(shellDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.3' }))
    eq('readDshRuntimeVersion reads the bundled runtime, not the shell',
      readDshRuntimeVersion({ get: () => ({ installAnchor: join(shellDir, 'package.json') }) }), '0.3.0-rc.3')
    const runtimeDir = join(root, 'anchor-runtime')
    mkdirSync(runtimeDir, { recursive: true })
    writeFileSync(join(runtimeDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.2.1-rc.2' }))
    eq('readDshRuntimeVersion reads a runtime anchor directly',
      readDshRuntimeVersion({ get: () => ({ installAnchor: join(runtimeDir, 'package.json') }) }), '0.2.1-rc.2')
    const emptyDir = join(root, 'anchor-empty')
    mkdirSync(emptyDir, { recursive: true })
    const savedDshVersion = process.env.DSH_VERSION
    process.env.DSH_VERSION = '9.9.9-env'
    eq('readDshRuntimeVersion falls back to DSH_VERSION',
      readDshRuntimeVersion({ get: () => ({ installAnchor: join(emptyDir, 'package.json') }) }), '9.9.9-env')
    if (savedDshVersion === undefined) delete process.env.DSH_VERSION
    else process.env.DSH_VERSION = savedDshVersion
  }

  // 1b2. Scan resolves registry packages the way the runtime does: installation copy first.
  {
    const dshHome = join(root, 'scan-home')
    const profileDir = join(dshHome, 'profiles', 'ScanTest')
    const installDir = join(root, 'scan-install')
    mkdirSync(join(installDir, 'node_modules', 'host-pkg'), { recursive: true })
    writeFileSync(join(installDir, 'package.json'), JSON.stringify({ name: 'dsh-scan-install', version: '1.0.0', dependencies: { 'host-pkg': '2.0.0' } }))
    writeFileSync(join(installDir, 'node_modules', 'host-pkg', 'package.json'), JSON.stringify({ name: 'host-pkg', version: '2.0.0' }))
    mkdirSync(join(profileDir, 'node_modules', 'host-pkg'), { recursive: true })
    mkdirSync(join(profileDir, 'node_modules', 'profile-pkg'), { recursive: true })
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'scan-profile', private: true, dependencies: { 'host-pkg': '1.0.0', 'profile-pkg': '1.0.0' } }))
    writeFileSync(join(profileDir, 'node_modules', 'host-pkg', 'package.json'), JSON.stringify({ name: 'host-pkg', version: '1.0.0' }))
    writeFileSync(join(profileDir, 'node_modules', 'profile-pkg', 'package.json'), JSON.stringify({ name: 'profile-pkg', version: '1.0.0' }))
    const scanStore = createUpgradeStore(join(dshHome, 'upgrade-center'))
    await scanStore.setAutoPackage('profile-pkg', true)
    const scan = await scanProfile({
      dshHome,
      profile: 'ScanTest',
      store: scanStore,
      installAnchor: join(installDir, 'package.json'),
      fetchLatest: async (name) => ({ status: 'ok', version: name === 'host-pkg' ? '3.0.0' : '1.1.0', dependencies: {}, engines: {} }),
    })
    const hostItem = scan.items.find((item) => item.name === 'host-pkg')
    const profileItem = scan.items.find((item) => item.name === 'profile-pkg')
    check('scan fixture succeeds', scan.ok === true, JSON.stringify(scan).slice(0, 200))
    eq('scan resolves installation copy before profile copy', hostItem?.installed, '2.0.0')
    eq('installation-provided package is bundled, not outdated', hostItem?.status, 'bundled')
    eq('installation-provided package carries the installation gate', hostItem?.autoBlockedReason, 'installation')
    eq('installation-provided package cannot be auto-updated', hostItem?.autoEligible, false)
    eq('installation-provided package cannot toggle auto-update', hostItem?.canAutoToggle, false)
    eq('scan keeps profile-owned registry package outdated', profileItem?.status, 'outdated')
    eq('profile-owned registry package is auto-eligible when configured', profileItem?.autoEligible, true)
    eq('scan summary counts bundled packages', scan.summary?.bundled, 1)
  }

  // 1c. Shared JSON reading (lib/json.js): a malformed or missing file yields null, a valid
  // file yields the parsed value, and the async and sync variants agree on every fixture.
  {
    const jsonDir = join(root, 'json-read')
    mkdirSync(jsonDir, { recursive: true })
    const objectFile = join(jsonDir, 'object.json')
    const arrayFile = join(jsonDir, 'array.json')
    const brokenFile = join(jsonDir, 'broken.json')
    const missingFile = join(jsonDir, 'missing.json')
    const emptyFile = join(jsonDir, 'empty.json')
    const objectValue = { name: 'demo-pkg', nested: { list: [1, 2] } }
    const arrayValue = [{ id: 1 }, 'two', 3]
    writeFileSync(objectFile, JSON.stringify(objectValue))
    writeFileSync(arrayFile, JSON.stringify(arrayValue))
    writeFileSync(brokenFile, '{ not json')
    writeFileSync(emptyFile, '')
    // Guard the malformed fixture: a missing or accidentally valid file would make the
    // "returns null" assertions below pass for the wrong reason.
    check('malformed fixture exists', existsSync(brokenFile), brokenFile)
    check('malformed fixture content is invalid JSON', (() => {
      try { JSON.parse(readFileSync(brokenFile, 'utf8')); return false } catch (e) { return e instanceof SyntaxError }
    })())
    const fixtures = [
      ['valid object', objectFile, objectValue],
      ['valid array', arrayFile, arrayValue],
      ['malformed JSON', brokenFile, null],
      ['missing file', missingFile, null],
    ]
    for (const [label, file, expected] of fixtures) {
      const syncValue = readJsonSync(file)
      const asyncValue = await readJson(file)
      eq(`readJson/readJsonSync agree on ${label}`, JSON.stringify(asyncValue), JSON.stringify(syncValue))
      eq(`readJsonSync matches expected value for ${label}`, JSON.stringify(syncValue), JSON.stringify(expected))
      eq(`readJson matches expected value for ${label}`, JSON.stringify(asyncValue), JSON.stringify(expected))
    }
    eq('readJsonSync parses a valid object', JSON.stringify(readJsonSync(objectFile)), JSON.stringify(objectValue))
    eq('readJson parses a valid object', JSON.stringify(await readJson(objectFile)), JSON.stringify(objectValue))
    eq('readJsonSync parses a valid array', JSON.stringify(readJsonSync(arrayFile)), JSON.stringify(arrayValue))
    eq('readJson parses a valid array', JSON.stringify(await readJson(arrayFile)), JSON.stringify(arrayValue))
    eq('readJsonSync returns null for malformed JSON', readJsonSync(brokenFile), null)
    eq('readJson returns null for malformed JSON', await readJson(brokenFile), null)
    eq('readJsonSync returns null for a missing file', readJsonSync(missingFile), null)
    eq('readJson returns null for a missing file', await readJson(missingFile), null)
    // Unreadable inputs: a directory path and an empty file both yield null, not a throw.
    eq('readJsonSync returns null for a directory path', readJsonSync(jsonDir), null)
    eq('readJson returns null for a directory path', await readJson(jsonDir), null)
    eq('readJsonSync returns null for an empty file', readJsonSync(emptyFile), null)
    eq('readJson returns null for an empty file', await readJson(emptyFile), null)
  }

  // 2. Tarball integrity + traversal safety + PAX UTF-8 tests
  const sampleTar = buildUstar([
    { name: 'package/package.json', content: JSON.stringify({ name: 'demo-pkg', version: '1.0.1' }) },
    { name: 'package/dist/index.js', content: 'export const x = 2;\n' },
  ])
  const sampleTgz = gzipSync(sampleTar)
  const sampleSha512 = 'sha512-' + createHash('sha512').update(sampleTgz).digest('base64')
  const sampleSha1 = createHash('sha1').update(sampleTgz).digest('hex')
  eq('verifyIntegrity sha512 ok', verifyIntegrity(sampleTgz, sampleSha512, null).algorithm, 'sha512')
  eq('verifyIntegrity sha1 fallback ok', verifyIntegrity(sampleTgz, null, sampleSha1).algorithm, 'sha1')
  eq('verifyIntegrity multi-SRI tries subsequent algorithm', verifyIntegrity(sampleTgz, `sha256-invalidDigest ${sampleSha512}`, null).algorithm, 'sha512')

  const paxEntries = parseTar(buildUstar([
    { name: 'package/truncated', pax: { path: 'package/dist/中文多字节路径模块.js' }, content: 'export const ok = 1;\n' },
    { name: 'package/dist/after.js', content: 'export const after = 2;\n' },
  ]))
  check('parseTar handles UTF-8 multi-byte PAX path without corrupting next record', paxEntries.has('dist/中文多字节路径模块.js') && paxEntries.has('dist/after.js'))

  let mismatchCaught = false
  try { verifyIntegrity(sampleTgz, 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', null) } catch { mismatchCaught = true }
  check('verifyIntegrity rejects mismatch', mismatchCaught)

  let traversalCaught = false
  try { parseTar(buildUstar([{ name: 'package/../../evil.txt', content: 'x' }])) } catch { traversalCaught = true }
  check('parseTar blocks path traversal', traversalCaught)

  let symlinkCaught = false
  try { parseTar(buildUstar([{ name: 'package/dist/bad', content: '', type: '2' }])) } catch { symlinkCaught = true }
  check('parseTar blocks symlinks', symlinkCaught)

  // 3. Idle monitor tests
  const listeners = new Map()
  let mockOpenSeq = 5
  const mockCtx = {
    on(ev, fn) { listeners.set(ev, fn); return () => listeners.delete(ev) },
    get(svc) {
      if (svc === 'sessions') return { list: () => [{ id: 's1' }] }
      if (svc === 'agents') return { turnBoundaryOf: () => ({ openTurnStartSeq: mockOpenSeq }) }
      return null
    },
  }
  const idleMonitor = createIdleMonitor(mockCtx, { initialActivityAt: Date.now() - 60_000 })
  eq('idle blocked on active turn', idleMonitor.check({ idleGraceMs: 10_000 }).reason, 'active-turn')
  mockOpenSeq = null
  eq('idle ok when no active turn and past grace', idleMonitor.check({ idleGraceMs: 10_000 }).idle, true)
  listeners.get('session/event')({}, { type: 'turn/end' })
  eq('idle blocked during grace after turn/end', idleMonitor.check({ idleGraceMs: 10_000 }).reason, 'grace-period')

  // 4. Store persistence tests
  const storeDir = join(root, 'uc-store')
  const store = createUpgradeStore(storeDir)
  const initialCfg = await store.loadConfig()
  eq('default autoPackages includes dsh-agy-link', initialCfg.autoPackages['dsh-agy-link'], true)
  await store.setAutoPackage('demo-pkg', true)
  const updatedCfg = await store.loadConfig()
  eq('setAutoPackage persists', updatedCfg.autoPackages['demo-pkg'], true)

  // 5. End-to-end L2 update, canary rollback, and manual rollback over local HTTP server
  const tgzGood = gzipSync(buildUstar([
    { name: 'package/package.json', content: JSON.stringify({ name: 'demo-pkg', version: '1.0.1', main: './dist/index.js', exports: { '.': './dist/index.js', './client': './dist/client.js' }, dsh: { client: { platform: 'web' } }, engines: { node: '>=20.0.0' } }) },
    { name: 'package/dist/index.js', content: 'export const v = "1.0.1";\n' },
    { name: 'package/dist/client.js', content: 'window.__client = "1.0.1";\n' },
  ]))
  const shaGood = 'sha512-' + createHash('sha512').update(tgzGood).digest('base64')

  const tgzBad = gzipSync(buildUstar([
    { name: 'package/package.json', content: JSON.stringify({ name: 'demo-pkg', version: '1.0.2', main: './dist/index.js', exports: { '.': './dist/index.js', './client': './dist/client.js' }, dsh: { client: { platform: 'web' } }, engines: { node: '>=20.0.0' } }) },
    { name: 'package/dist/index.js', content: 'export const v = "1.0.2-broken";\n' },
    { name: 'package/dist/client.js', content: 'window.__client = "1.0.2";\n' },
  ]))
  const shaBad = 'sha512-' + createHash('sha512').update(tgzBad).digest('base64')

  const tgzExportsOnly = gzipSync(buildUstar([
    { name: 'package/package.json', content: JSON.stringify({ name: 'exports-pkg', version: '1.0.1', exports: { '.': { import: './dist/entry.mjs' } }, engines: { node: '>=20.0.0' } }) },
    { name: 'package/dist/entry.mjs', content: 'export const v = "1.0.1";\n' },
  ]))
  const shaExports = 'sha512-' + createHash('sha512').update(tgzExportsOnly).digest('base64')

  let altTgz = sampleTgz
  let port = 0
  const extraRoutes = new Map()
  function addPackageRoute(name, version, entries, engines = { node: '>=20.0.0' }) {
    const tgz = gzipSync(buildUstar(entries))
    const integrity = 'sha512-' + createHash('sha512').update(tgz).digest('base64')
    extraRoutes.set(`/${name}/${version}`, {
      type: 'application/json',
      body: JSON.stringify({ name, version, engines, dist: { tarball: `http://127.0.0.1:${port}/${name}-${version}.tgz`, integrity } }),
    })
    extraRoutes.set(`/${name}-${version}.tgz`, { type: 'application/octet-stream', body: tgz })
  }
  function bundleTarballEntries(name, version) {
    return [
      { name: 'package/package.json', content: JSON.stringify({ name, version, main: './dist/index.js', exports: { '.': './dist/index.js' }, engines: { node: '>=20.0.0' } }) },
      { name: 'package/dist/index.js', content: `export const v = ${JSON.stringify(version)};\n` },
    ]
  }
  function createLocalBundle(dir, name, version) {
    mkdirSync(join(dir, 'dist'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name,
      version,
      main: './dist/index.js',
      exports: { '.': './dist/index.js' },
      meta: { title: name, description: 'verify fixture' },
    }))
    writeFileSync(join(dir, 'dist', 'index.js'), `export const v = ${JSON.stringify(version)};\n`)
  }
  // Loader entry whose fiber/moduleNamespace identity changes when the files on disk change,
  // the way dsh-hmr updates an entry in place after a successful reload.
  function makeVersionEntry(name, dir) {
    let cachedVersion = null
    let cachedFiber = null
    let cachedNamespace = null
    const current = () => {
      let version = cachedVersion
      try { version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version } catch {}
      if (version !== cachedVersion || cachedFiber === null) {
        cachedVersion = version
        cachedFiber = { state: 2, error: null }
        cachedNamespace = { version }
      }
      return { fiber: cachedFiber, moduleNamespace: cachedNamespace }
    }
    return {
      options: { name },
      get fiber() { return current().fiber },
      get moduleNamespace() { return current().moduleNamespace },
    }
  }
  server = createServer((req, res) => {
    const extra = extraRoutes.get(req.url)
    if (extra) {
      res.writeHead(200, { 'content-type': extra.type })
      res.end(extra.body)
      return
    }
    if (req.url === '/demo-pkg/1.0.1') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ name: 'demo-pkg', version: '1.0.1', engines: { node: '>=20.0.0' }, dist: { tarball: `http://127.0.0.1:${port}/demo-pkg-1.0.1.tgz`, integrity: shaGood } }))
      return
    }
    if (req.url === '/demo-pkg/1.0.2') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ name: 'demo-pkg', version: '1.0.2', engines: { node: '>=20.0.0' }, dist: { tarball: `http://127.0.0.1:${port}/demo-pkg-1.0.2.tgz`, integrity: shaBad } }))
      return
    }
    if (req.url === '/exports-pkg/1.0.1') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ name: 'exports-pkg', version: '1.0.1', engines: { node: '>=20.0.0' }, dist: { tarball: `http://127.0.0.1:${port}/exports-pkg-1.0.1.tgz`, integrity: shaExports } }))
      return
    }
    if (req.url === '/demo-pkg-1.0.1.tgz') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end(tgzGood)
      return
    }
    if (req.url === '/demo-pkg-1.0.2.tgz') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end(tgzBad)
      return
    }
    if (req.url === '/exports-pkg-1.0.1.tgz') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end(tgzExportsOnly)
      return
    }
    if (req.url === '/shasum-pkg.tgz') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end(altTgz)
      return
    }
    res.writeHead(404); res.end()
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  port = server.address().port

  const bundleDir = join(root, 'demo-pkg')
  mkdirSync(join(bundleDir, 'dist'), { recursive: true })
  writeFileSync(join(bundleDir, 'package.json'), JSON.stringify({
    name: 'demo-pkg',
    version: '1.0.0',
    main: './dist/index.js',
    exports: { '.': './dist/index.js', './client': './dist/client.js' },
    dsh: { client: { platform: 'web' } },
    meta: { title: '演示插件', description: '用于测试升级中心的临时插件' },
  }))
  writeFileSync(join(bundleDir, 'dist', 'index.js'), 'export const v = "1.0.0";\n')
  writeFileSync(join(bundleDir, 'dist', 'stale-old.js'), '// stale\n')
  writeFileSync(join(bundleDir, 'dist', 'client.js'), 'window.__client = "1.0.0";\n')

  let fiberState = 2
  let hmrListeners = new Set()
  const mockHostCtx = {
    on(ev, fn) {
      if (ev === 'hmr/reload') { hmrListeners.add(fn); return () => hmrListeners.delete(fn) }
      return () => {}
    },
    get(svc) {
      if (svc === 'hmr') {
        return {
          runExclusive: async (fn) => {
            const r = await fn()
            setTimeout(() => { for (const fnL of [...hmrListeners]) fnL(new Map([['demo-pkg', { filename: join(bundleDir, 'dist', 'index.js') }]])) }, 20)
            return r
          },
        }
      }
      if (svc === 'loader') {
        return { entries: () => [{ options: { name: 'demo-pkg' }, fiber: { state: fiberState, error: fiberState === 3 ? new Error('boom') : null } }] }
      }
      return null
    },
  }

  const stageCheck = await downloadAndStage({
    name: 'demo-pkg',
    version: '1.0.1',
    tarballUrl: `http://127.0.0.1:${port}/demo-pkg-1.0.1.tgz`,
    integrity: shaGood,
    cacheRoot: store.cacheRoot,
  })
  eq('downloadAndStage not cached initially', stageCheck.cached, false)
  const stageHit = await downloadAndStage({
    name: 'demo-pkg',
    version: '1.0.1',
    tarballUrl: `http://127.0.0.1:${port}/demo-pkg-1.0.1.tgz`,
    integrity: shaGood,
    cacheRoot: store.cacheRoot,
  })
  eq('downloadAndStage reuses cache', stageHit.cached, true)

  const shasumTarA = gzipSync(buildUstar([
    { name: 'package/package.json', content: JSON.stringify({ name: 'demo-pkg', version: '1.0.1-shasum' }) },
    { name: 'package/dist/index.js', content: 'export const x = 2;\n' },
  ]))
  altTgz = shasumTarA
  const stageSha1A = await downloadAndStage({
    name: 'demo-pkg',
    version: '1.0.1-shasum',
    tarballUrl: `http://127.0.0.1:${port}/shasum-pkg.tgz`,
    integrity: null,
    shasum: createHash('sha1').update(shasumTarA).digest('hex'),
    cacheRoot: store.cacheRoot,
  })
  eq('downloadAndStage shasum initial miss', stageSha1A.cached, false)
  const altTar = buildUstar([
    { name: 'package/package.json', content: JSON.stringify({ name: 'demo-pkg', version: '1.0.1-shasum' }) },
    { name: 'package/dist/index.js', content: 'export const x = 99;\n' },
  ])
  altTgz = gzipSync(altTar)
  const altSha1 = createHash('sha1').update(altTgz).digest('hex')
  const stageSha1B = await downloadAndStage({
    name: 'demo-pkg',
    version: '1.0.1-shasum',
    tarballUrl: `http://127.0.0.1:${port}/shasum-pkg.tgz`,
    integrity: null,
    shasum: altSha1,
    cacheRoot: store.cacheRoot,
  })
  eq('downloadAndStage invalidates cache when shasum changes', stageSha1B.cached, false)

  const item101 = {
    name: 'demo-pkg',
    title: '演示插件',
    kind: 'link',
    localDirectory: bundleDir,
    installed: '1.0.0',
    latest: '1.0.1',
    status: 'outdated',
    enabled: true,
    hasLocalPatch: false,
  }
  const okRes = await applyUpdate({
    ctx: mockHostCtx,
    item: item101,
    mode: 'auto',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
  })
  eq('L2 update succeeds', okRes.ok, true)
  eq('L2 clientChanged detected', okRes.clientChanged, true)
  check('L2 reload evidence marks the hmr event', okRes.reload?.hmrEvent === true && okRes.reload?.mode === 'entry')
  check('L2 reload evidence does not invent an entry-identity hit', okRes.reload?.entryIdentity === false)
  eq('L2 reload evidence did not time out', okRes.reload?.timeout, false)
  eq('L2 reload evidence records the hmr event as first source', okRes.reload?.first, 'event')
  const stateAfterL2 = await store.loadState()
  check('L2 success history entry carries the same reload evidence as lastResult', JSON.stringify(stateAfterL2.history[0]?.reload) === JSON.stringify(okRes.reload))
  const pkgAfter101 = JSON.parse(readFileSync(join(bundleDir, 'package.json'), 'utf8'))
  eq('L2 updated version on disk', pkgAfter101.version, '1.0.1')
  eq('L2 preserved meta.title', pkgAfter101.meta?.title, '演示插件')
  check('L2 cleaned stale dist file', !existsSync(join(bundleDir, 'dist', 'stale-old.js')))

  // Canary failure -> automatic rollback
  fiberState = 3
  const okCtxFail = {
    ...mockHostCtx,
    get(svc) {
      if (svc === 'hmr') {
        return {
          runExclusive: async (fn) => {
            const r = await fn()
            setTimeout(() => { for (const fnL of [...hmrListeners]) fnL(new Map([['demo-pkg', { filename: join(bundleDir, 'dist', 'index.js') }]])) }, 20)
            return r
          },
        }
      }
      if (svc === 'loader') {
        return { entries: () => [{ options: { name: 'demo-pkg' }, fiber: { state: fiberState, error: fiberState === 3 ? new Error('canary crash') : null } }] }
      }
      return null
    },
  }
  const failRes = await applyUpdate({
    ctx: okCtxFail,
    item: { ...item101, installed: '1.0.1', latest: '1.0.2' },
    mode: 'auto',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
  })
  eq('L2 canary failure returns ok=false', failRes.ok, false)
  eq('L2 canary failure sets rolledBack=true', failRes.rolledBack, true)
  eq('L2 canary failure keeps the original reason text', failRes.reason, 'plugin fiber failed after reload: canary crash')
  check('L2 canary failure still carries reload evidence', failRes.reload?.hmrEvent === true && failRes.reload?.mode === 'entry')
  const pkgAfterRollback = JSON.parse(readFileSync(join(bundleDir, 'package.json'), 'utf8'))
  eq('L2 auto-rollback restored 1.0.1 on disk', pkgAfterRollback.version, '1.0.1')
  const stateAfterFail = await store.loadState()
  check('L2 recorded 1.0.2 in failedVersions', Boolean(stateAfterFail.failedVersions['demo-pkg']?.['1.0.2']))

  // Manual rollback restores 1.0.0 and records 1.0.1 as skipped ('manual-rollback')
  const rb1 = await rollbackPackage({
    ctx: mockHostCtx,
    item: { ...item101, installed: '1.0.1' },
    store,
    reloadTimeoutMs: 250,
  })
  eq('rollbackPackage succeeds', rb1.ok, true)
  eq('rollbackPackage restores 1.0.0', rb1.restored, '1.0.0')
  eq('disk version after manual rollback is 1.0.0', JSON.parse(readFileSync(join(bundleDir, 'package.json'), 'utf8')).version, '1.0.0')
  const stateAfterManualRb = await store.loadState()
  check('rollbackPackage prevents auto re-upgrade to rolled-back version', Boolean(stateAfterManualRb.failedVersions['demo-pkg']?.['1.0.1']))
  const blockedManualRbAuto = await applyUpdate({
    ctx: mockHostCtx,
    item: { ...item101, installed: '1.0.0', latest: '1.0.1', status: 'outdated' },
    mode: 'auto',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
  })
  eq('auto mode blocks re-installing rolled-back version', blockedManualRbAuto.ok, false)

  // Clear failedVersion so we can test post-download idle deferral + dsh-hmr self-rollback detection
  await store.clearFailedVersion('demo-pkg', '1.0.1')
  const deferredMidDownload = await applyUpdate({
    ctx: mockHostCtx,
    item: { ...item101, installed: '1.0.0', latest: '1.0.1', status: 'outdated' },
    mode: 'auto',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
    idleCheck: () => ({ idle: false, reason: 'active-turn' }),
  })
  eq('post-download idle check defers before touching disk', deferredMidDownload.deferred, true)
  eq('disk version stays 1.0.0 after idle defer', JSON.parse(readFileSync(join(bundleDir, 'package.json'), 'utf8')).version, '1.0.0')

  // Simulate dsh-hmr partialReload throwing & resetting entry.fiber in-memory WITHOUT hmr/reload while returning FIBER_ACTIVE
  const oldNs = Symbol('oldNs')
  const sharedEntry = { options: { name: 'demo-pkg' }, moduleNamespace: oldNs, fiber: { state: 2, error: null } }
  const hmrSelfRollbackCtx = {
    on: () => () => {},
    get(svc) {
      if (svc === 'hmr') {
        return {
          runExclusive: async (fn) => {
            const r = await fn()
            sharedEntry.fiber = { state: 2, error: null }
            return r
          },
        }
      }
      if (svc === 'loader') return { entries: () => [sharedEntry] }
      return null
    },
  }
  const hmrSelfRbRes = await applyUpdate({
    ctx: hmrSelfRollbackCtx,
    item: { ...item101, installed: '1.0.0', latest: '1.0.1', status: 'outdated' },
    mode: 'auto',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
    reloadTimeoutMs: 120,
  })
  eq('hmr self-rollback detected and fails canary', hmrSelfRbRes.rolledBack, true)
  eq('hmr self-rollback reports the in-memory rollback reason', hmrSelfRbRes.reason, 'plugin hot reload failed and dsh-hmr rolled back in memory')
  eq('hmr self-rollback restores 1.0.0 on disk', JSON.parse(readFileSync(join(bundleDir, 'package.json'), 'utf8')).version, '1.0.0')

  // Pure exports['.'] bundle (no main) detects missing hmr/reload and rolls back
  const exportsDir = join(root, 'exports-pkg')
  mkdirSync(join(exportsDir, 'dist'), { recursive: true })
  writeFileSync(join(exportsDir, 'package.json'), JSON.stringify({
    name: 'exports-pkg',
    version: '1.0.0',
    exports: { '.': { import: './dist/entry.mjs' } },
  }))
  writeFileSync(join(exportsDir, 'dist', 'entry.mjs'), 'export const v = "1.0.0";\n')
  const silentNoReloadCtx = {
    on: () => () => {},
    get(svc) {
      if (svc === 'hmr') return { runExclusive: async (fn) => fn() }
      if (svc === 'loader') return { entries: () => [{ options: { name: 'exports-pkg' }, fiber: { state: 2, error: null } }] }
      return null
    },
  }
  const exportsRbRes = await applyUpdate({
    ctx: silentNoReloadCtx,
    item: { name: 'exports-pkg', title: 'Exports', kind: 'link', localDirectory: exportsDir, installed: '1.0.0', latest: '1.0.1', status: 'outdated', enabled: true, hasLocalPatch: false },
    mode: 'auto',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
    reloadTimeoutMs: 120,
  })
  eq('exports-only entry change without hmr/reload triggers rollback', exportsRbRes.rolledBack, true)
  eq('exports-only rollback keeps the timeout reason text', exportsRbRes.reason, 'plugin hot reload did not complete (hmr rolled back or timed out)')
  check('exports-only rollback reports a timeout without hmr event or identity', exportsRbRes.reload?.timeout === true && exportsRbRes.reload?.hmrEvent === false && exportsRbRes.reload?.entryIdentity === false)
  eq('exports-only rollback records the timeout as first source', exportsRbRes.reload?.first, 'timeout')
  eq('exports-only rollback restores disk version', JSON.parse(readFileSync(join(exportsDir, 'package.json'), 'utf8')).version, '1.0.0')

  // Cross-major auto update goes through the same download, canary reload and rollback path.
  const majorDir = join(root, 'major-pkg')
  createLocalBundle(majorDir, 'major-pkg', '1.0.0')
  addPackageRoute('major-pkg', '2.0.0', bundleTarballEntries('major-pkg', '2.0.0'))
  const majorEntry = makeVersionEntry('major-pkg', majorDir)
  const majorCtx = {
    on: () => () => {},
    get(svc) {
      if (svc === 'hmr') return { runExclusive: async (operation) => operation() }
      if (svc === 'loader') return { entries: () => [majorEntry] }
      return null
    },
  }
  const majorRes = await applyUpdate({
    ctx: majorCtx,
    item: { name: 'major-pkg', title: 'Major', kind: 'link', localDirectory: majorDir, installed: '1.0.0', latest: '2.0.0', status: 'outdated', enabled: true, hasLocalPatch: false },
    mode: 'auto',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
    reloadTimeoutMs: 150,
  })
  eq('cross-major auto update succeeds', majorRes.ok, true)
  eq('cross-major auto update writes 2.0.0 on disk', JSON.parse(readFileSync(join(majorDir, 'package.json'), 'utf8')).version, '2.0.0')
  eq('cross-major auto update records auto mode history', (await store.loadState()).history[0]?.mode, 'auto')

  // Private package cannot be updated from npm
  const privDir = join(root, 'priv-pkg')
  mkdirSync(privDir, { recursive: true })
  writeFileSync(join(privDir, 'package.json'), JSON.stringify({ name: 'demo-pkg', version: '1.0.0', private: true }))
  const privRes = await applyUpdate({
    ctx: mockHostCtx,
    item: { ...item101, localDirectory: privDir, installed: '1.0.0', latest: '1.0.1', status: 'outdated' },
    mode: 'manual',
    force: true,
    registry: `http://127.0.0.1:${port}`,
    store,
  })
  eq('private package refused by applyUpdate', privRes.ok, false)

  // Local patch protection guard
  writeFileSync(join(bundleDir, 'LOCAL-PATCH.md'), '# local patch\n')
  const patchBlocked = await applyUpdate({
    ctx: mockHostCtx,
    item: { ...item101, installed: '1.0.1', latest: '1.0.1', status: 'outdated', hasLocalPatch: true },
    mode: 'auto',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
  })
  eq('LOCAL-PATCH.md blocks auto update', patchBlocked.ok, false)

  // 7. HMR transaction inheritance and reload evidence
  const matchDir = join(root, 'match-pkg')
  mkdirSync(matchDir, { recursive: true })
  const matchReload = typeof updaterExports.reloadMatchesBundle === 'function' ? updaterExports.reloadMatchesBundle : () => null
  check('reloadMatchesBundle exposed for attribution tests', typeof updaterExports.reloadMatchesBundle === 'function')
  eq('empty hmr/reload map is not attributed to the bundle', matchReload(new Map(), matchDir), false)
  eq('non-map hmr payload is not attributed to the bundle', matchReload(null, matchDir), false)
  eq('hmr/reload entry without filename is not attributed', matchReload(new Map([['p', { runtime: {} }]]), matchDir), false)
  const insideUrl = pathToFileURL(join(matchDir, 'dist', 'index.js')).href
  eq('file URL inside targetDir matches', matchReload(new Map([['p', { filename: insideUrl }]]), matchDir), true)
  eq('file URL outside targetDir does not match', matchReload(new Map([['p', { filename: pathToFileURL(join(root, 'other-pkg', 'dist', 'index.js')).href }]]), matchDir), false)
  eq('plain path inside targetDir still matches', matchReload(new Map([['p', { filename: join(matchDir, 'dist', 'index.js') }]]), matchDir), true)
  const toggledCaseDir = matchDir.replace(/[a-zA-Z]/g, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))
  eq('reload matching folds case only where the filesystem does', matchReload(new Map([['p', { filename: insideUrl }]]), toggledCaseDir), process.platform === 'win32')

  // D2: dsh-hmr replaced the loader entry (new fiber + namespace, ACTIVE) but no hmr/reload
  // event reached us -> the update must be judged from entry identity instead of timing out.
  const reloadDir = join(root, 'reload-pkg')
  createLocalBundle(reloadDir, 'reload-pkg', '1.0.0')
  addPackageRoute('reload-pkg', '1.0.1', bundleTarballEntries('reload-pkg', '1.0.1'))
  const reloadEntry = makeVersionEntry('reload-pkg', reloadDir)
  const silentReloadCtx = {
    on: () => () => {},
    get(svc) {
      if (svc === 'hmr') return { runExclusive: async (operation) => operation() }
      if (svc === 'loader') return { entries: () => [reloadEntry] }
      return null
    },
  }
  const silentReloadRes = await applyUpdate({
    ctx: silentReloadCtx,
    item: { name: 'reload-pkg', title: 'Reload', kind: 'link', localDirectory: reloadDir, installed: '1.0.0', latest: '1.0.1', status: 'outdated', enabled: true, hasLocalPatch: false },
    mode: 'manual',
    force: true,
    registry: `http://127.0.0.1:${port}`,
    store,
    reloadTimeoutMs: 150,
  })
  eq('reload accepted from fiber identity when hmr/reload is missing', silentReloadRes.ok, true)
  check('identity-based reload did not report a reload timeout', silentReloadRes.reason !== 'plugin hot reload did not complete (hmr rolled back or timed out)', silentReloadRes.reason)
  eq('identity-based reload evidence reports mode entry', silentReloadRes.reload?.mode, 'entry')
  check('identity-based reload evidence sets entryIdentity without hmrEvent', silentReloadRes.reload?.entryIdentity === true && silentReloadRes.reload?.hmrEvent === false)
  eq('identity-based reload evidence did not fall back to timeout', silentReloadRes.reload?.timeout, false)
  eq('identity-based reload evidence records identity as first source', silentReloadRes.reload?.first, 'identity')
  eq('disk version after identity-based reload', JSON.parse(readFileSync(join(reloadDir, 'package.json'), 'utf8')).version, '1.0.1')

  // D1: HMR reloads a plugin inside its own transaction; timers created by apply() inherit the
  // AsyncLocalStorage lock for their whole lifetime. Updates driven from such a timer must
  // still be able to replace files instead of failing with "HMR transactions cannot be nested".
  const lockDir = join(root, 'lock-pkg')
  createLocalBundle(lockDir, 'lock-pkg', '1.0.0')
  addPackageRoute('lock-pkg', '1.0.1', bundleTarballEntries('lock-pkg', '1.0.1'))
  const executing = new AsyncLocalStorage()
  const lockEntry = makeVersionEntry('lock-pkg', lockDir)
  const lockCtx = {
    on: () => () => {},
    get(svc) {
      if (svc === 'hmr') {
        return {
          runExclusive(operation) {
            if (executing.getStore()) return Promise.reject(new Error('HMR transactions cannot be nested'))
            return executing.run(true, operation)
          },
        }
      }
      if (svc === 'loader') return { entries: () => [lockEntry] }
      return null
    },
  }
  let inheritedStore
  await new Promise((resolveTimer) => {
    executing.run(true, () => {
      setTimeout(() => { inheritedStore = executing.getStore(); resolveTimer() }, 5)
    })
  })
  eq('timer created inside an HMR transaction inherits its lock', inheritedStore, true)
  const lockedRes = await new Promise((resolveDrive) => {
    executing.run(true, () => {
      setTimeout(() => {
        resolveDrive(applyUpdate({
          ctx: lockCtx,
          item: { name: 'lock-pkg', title: 'Lock', kind: 'link', localDirectory: lockDir, installed: '1.0.0', latest: '1.0.1', status: 'outdated', enabled: true, hasLocalPatch: false },
          mode: 'manual',
          force: true,
          registry: `http://127.0.0.1:${port}`,
          store,
          reloadTimeoutMs: 150,
        }))
      }, 5)
    })
  })
  eq('update from an inherited HMR context replaces files', lockedRes.ok, true)
  const lockState = await store.loadState()
  check('inherited-lock update records no failure', !lockState.failedVersions['lock-pkg']?.['1.0.1'], JSON.stringify(lockState.failedVersions['lock-pkg'] || null))
  eq('disk version after inherited-lock update', JSON.parse(readFileSync(join(lockDir, 'package.json'), 'utf8')).version, '1.0.1')

  // Reload mode 'none': nothing in the loader and no hmr-visible change -> evidence stays honest.
  const noneDir = join(root, 'none-pkg')
  createLocalBundle(noneDir, 'none-pkg', '1.0.0')
  addPackageRoute('none-pkg', '1.0.1', bundleTarballEntries('none-pkg', '1.0.1'))
  const noneRes = await applyUpdate({
    ctx: mockHostCtx,
    item: { name: 'none-pkg', title: 'None', kind: 'link', localDirectory: noneDir, installed: '1.0.0', latest: '1.0.1', status: 'outdated', enabled: true, hasLocalPatch: false },
    mode: 'manual',
    force: true,
    registry: `http://127.0.0.1:${port}`,
    store,
  })
  eq('none-mode update succeeds', noneRes.ok, true)
  eq('none-mode reload evidence reports mode none', noneRes.reload?.mode, 'none')
  eq('none-mode reload evidence reports no hmr event', noneRes.reload?.hmrEvent, false)
  eq('none-mode reload evidence reports no entry identity', noneRes.reload?.entryIdentity, false)
  eq('none-mode reload evidence reports no timeout', noneRes.reload?.timeout, false)
  eq('none-mode reload evidence records no source', noneRes.reload?.first, 'none')

  // Engine incompatibility is a declaration, not a runtime fact: a plain manual update is
  // refused, auto never crosses it even with force, and an explicit manual force does.
  const incompatDir = join(root, 'incompat-pkg')
  createLocalBundle(incompatDir, 'incompat-pkg', '1.0.0')
  addPackageRoute('incompat-pkg', '1.0.1', bundleTarballEntries('incompat-pkg', '1.0.1'), { node: '>=20.0.0', dsh: '>=0.2.1-rc.2 <0.4.0-0' })
  const incompatItem = { name: 'incompat-pkg', title: 'Incompat', kind: 'link', localDirectory: incompatDir, installed: '1.0.0', latest: '1.0.1', status: 'outdated', enabled: true, hasLocalPatch: false }
  const refusedRes = await applyUpdate({
    ctx: mockHostCtx,
    item: incompatItem,
    mode: 'manual',
    force: false,
    registry: `http://127.0.0.1:${port}`,
    store,
    dshVersion: '2.0.29-next',
  })
  eq('incompatible engines refuse a plain manual update', refusedRes.ok, false)
  check('incompatible refusal names the engine range', /does not satisfy/.test(refusedRes.reason || ''))
  const autoForcedRes = await applyUpdate({
    ctx: mockHostCtx,
    item: incompatItem,
    mode: 'auto',
    force: true,
    registry: `http://127.0.0.1:${port}`,
    store,
    dshVersion: '2.0.29-next',
  })
  eq('auto-update never crosses incompatible engines even with force', autoForcedRes.ok, false)
  const forcedRes = await applyUpdate({
    ctx: mockHostCtx,
    item: incompatItem,
    mode: 'manual',
    force: true,
    registry: `http://127.0.0.1:${port}`,
    store,
    dshVersion: '2.0.29-next',
  })
  eq('manual force crosses incompatible engines', forcedRes.ok, true)

  // 5b. Registry packages update through the DSH plugin manager's updateBundle API.
  {
    const regStore = createUpgradeStore(join(root, 'uc-registry'))
    const registryItem = { name: 'reg-pkg', title: 'Registry', kind: 'registry', installed: '1.0.0', latest: '1.0.1', status: 'outdated', enabled: true, hasLocalPatch: false }
    const calls = []
    let legacyCalls = 0
    const regCtx = {
      get(svc) {
        if (svc !== 'pluginManager') return null
        return {
          updateBundle: async (name, version) => {
            calls.push([name, version])
            return { from: '1.0.0', to: version, step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: name } }
          },
          updatePackage: async () => { legacyCalls += 1; return {} },
        }
      },
    }
    const regRes = await applyUpdate({ ctx: regCtx, item: registryItem, mode: 'auto', force: false, registry: 'http://127.0.0.1:9', store: regStore })
    eq('registry update succeeds through updateBundle', regRes.ok, true)
    eq('registry update calls updateBundle with name and version', calls.length === 1 && calls[0][0] === 'reg-pkg' && calls[0][1] === '1.0.1', true)
    eq('registry update never calls updatePackage', legacyCalls, 0)
    const regState = await regStore.loadState()
    eq('registry success records history', regState.history[0]?.ok === true && regState.history[0]?.mode === 'auto' && regState.history[0]?.to === '1.0.1', true)

    const bundledCallCount = calls.length
    const bundledRes = await applyUpdate({ ctx: regCtx, item: { ...registryItem, status: 'bundled', installationManaged: true }, mode: 'manual', force: true, registry: 'http://127.0.0.1:9', store: regStore })
    check('installation-managed package is refused before updateBundle', bundledRes.ok === false && /installation/.test(bundledRes.reason || '') && calls.length === bundledCallCount)

    const refuseCtx = {
      get(svc) {
        if (svc !== 'pluginManager') return null
        return { updateBundle: async (name, version) => ({ from: '1.0.0', to: version, step: 'check', result: { changed: false, application: 'failed', stage: 'install', target: name, error: { code: 'invalid-spec', diagnostic: 'declares no semver version' } } }) }
      },
    }
    const refused = await applyUpdate({ ctx: refuseCtx, item: { ...registryItem, latest: '1.0.2' }, mode: 'auto', force: false, registry: 'http://127.0.0.1:9', store: regStore })
    eq('registry refusal reports the manager diagnostic', refused.reason, 'declares no semver version')
    const refusedState = await regStore.loadState()
    check('registry refusal records the failed version', Boolean(refusedState.failedVersions['reg-pkg']?.['1.0.2']))
    eq('registry refusal records a failed history entry', refusedState.history[0]?.ok === false && refusedState.history[0]?.reason === 'declares no semver version', true)

    const missing = await applyUpdate({ ctx: { get: () => null }, item: { ...registryItem, latest: '1.0.3' }, mode: 'auto', force: false, registry: 'http://127.0.0.1:9', store: regStore })
    eq('missing pluginManager reports unavailable', missing.reason, 'pluginManager service unavailable')
    const missingState = await regStore.loadState()
    check('missing pluginManager records the attempt in history', missingState.history[0]?.ok === false && missingState.history[0]?.reason === 'pluginManager service unavailable')
    check('missing pluginManager does not blacklist the version', !missingState.failedVersions['reg-pkg']?.['1.0.3'])

    const throwing = await applyUpdate({ ctx: { get: () => ({ updateBundle: async () => { throw new Error('manager exploded') } }) }, item: { ...registryItem, latest: '1.0.4' }, mode: 'auto', force: false, registry: 'http://127.0.0.1:9', store: regStore })
    eq('throwing updateBundle returns its error', throwing.reason, 'manager exploded')
    const throwingState = await regStore.loadState()
    check('throwing updateBundle records the attempt in history', throwingState.history[0]?.ok === false && throwingState.history[0]?.reason === 'manager exploded')
    check('throwing updateBundle does not blacklist the version', !throwingState.failedVersions['reg-pkg']?.['1.0.4'])
  }

  // 5c. Failed auto cycles are logged once and cooled down instead of retrying every 30 seconds.
  {
    const ctlHome = join(root, 'ctl-home')
    const ctlProfile = join(ctlHome, 'profiles', 'CtlProfile')
    const ctlPkg = join(ctlProfile, 'node_modules', 'ctl-pkg')
    mkdirSync(ctlPkg, { recursive: true })
    mkdirSync(join(ctlHome, 'upgrade-center'), { recursive: true })
    writeFileSync(join(ctlProfile, 'package.json'), JSON.stringify({ name: 'ctl-profile', private: true, dependencies: { 'ctl-pkg': '1.0.0' } }))
    writeFileSync(join(ctlPkg, 'package.json'), JSON.stringify({ name: 'ctl-pkg', version: '1.0.0', meta: { title: 'Ctl' } }))
    writeFileSync(join(ctlHome, 'upgrade-center', 'config.json'), JSON.stringify({ version: 1, autoCheckIntervalMs: 60000, idleGraceMs: 0, autoPackages: { 'ctl-pkg': true } }))
    let managerCalls = 0
    const warnings = []
    const ctlCtx = {
      on: () => () => {},
      logger: { info: () => {}, warn: (line) => { warnings.push(line) } },
      get(svc) {
        if (svc === 'profileContext') return { installAnchor: join(root, 'ctl-install', 'package.json') }
        if (svc === 'sessions') return { list: () => [] }
        if (svc === 'agents') return { turnBoundaryOf: () => ({ openTurnStartSeq: null }) }
        if (svc === 'pluginManager') {
          return {
            updateBundle: async (name, version) => {
              managerCalls += 1
              return { from: '1.0.0', to: version, step: 'install', result: { changed: false, application: 'cancelled', stage: 'install', target: name } }
            },
          }
        }
        return null
      },
    }
    const controller = createUpgradeController(ctlCtx, {
      dshHome: ctlHome,
      fetchLatest: async () => ({ status: 'ok', version: '1.0.1', dependencies: {}, engines: {} }),
    })
    await controller.runAutoCycle()
    eq('first auto cycle attempts the registry update through updateBundle', managerCalls, 1)
    check('auto failure is logged as a warning', warnings.some((line) => line.includes('auto-update failed for ctl-pkg@1.0.1')), JSON.stringify(warnings))
    await controller.runAutoCycle()
    eq('second auto cycle within the cooldown does not retry', managerCalls, 1)
  }

  // 5d. Hot-reloaded auto-check timers and registry updates escape dsh-hmr's AsyncLocalStorage transaction.
  {
    const hmrExec = new AsyncLocalStorage()
    let exclusiveCalls = 0
    let storeInsideExclusive = null
    const realStyleHmr = {
      executing: hmrExec,
      runExclusive(operation) {
        if (hmrExec.getStore()) return Promise.reject(new Error('HMR transactions cannot be nested'))
        exclusiveCalls += 1
        return hmrExec.run(true, async () => {
          storeInsideExclusive = hmrExec.getStore()
          return operation()
        })
      },
    }
    const hmrCtx = {
      get(svc) {
        if (svc === 'hmr') return realStyleHmr
        if (svc === 'pluginManager') {
          return {
            async updateBundle(name, version) {
              try {
                await realStyleHmr.runExclusive(async () => {})
                return { from: '1.0.0', to: version, step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: name } }
              } catch (error) {
                return { from: '1.0.0', to: version, step: 'remove', result: { changed: false, application: 'failed', stage: 'remove', target: name, error: { code: 'operation-error', diagnostic: error.message } } }
              }
            },
          }
        }
        return null
      },
    }

    // Timers registered during an HMR reload (executing === true) must run outside executing.
    const observedStores = []
    let stopTimers = () => {}
    await new Promise((resolveDone) => {
      hmrExec.run(true, () => {
        stopTimers = scheduleAutoChecks(hmrCtx, () => {
          observedStores.push(hmrExec.getStore())
          if (observedStores.length >= 2) {
            stopTimers()
            resolveDone()
          }
        }, { initialDelayMs: 5, retryIntervalMs: 12 })
      })
    })
    stopTimers()
    eq('scheduleAutoChecks fires both initial and interval timers', observedStores.length >= 2, true)
    eq('initial timer created inside HMR reload escapes executing store', observedStores[0], undefined)
    eq('interval timer created inside HMR reload escapes executing store', observedStores[1], undefined)

    // Registry update invoked from an already-leaked timer still escapes executing and enters runExclusive.
    const hmrRegStore = createUpgradeStore(join(root, 'uc-hmr-registry'))
    const leakedRegRes = await new Promise((resolveDrive) => {
      hmrExec.run(true, () => {
        setTimeout(() => {
          resolveDrive(applyUpdate({
            ctx: hmrCtx,
            item: { name: 'hmr-reg-pkg', title: 'HmrReg', kind: 'registry', installed: '1.0.0', latest: '1.1.0', status: 'outdated', enabled: true, hasLocalPatch: false },
            mode: 'auto',
            force: false,
            registry: 'http://127.0.0.1:9',
            store: hmrRegStore,
          }))
        }, 5)
      })
    })
    eq('registry update from leaked HMR context succeeds via updateBundle', leakedRegRes.ok, true)
    eq('registry update entered hmr.runExclusive cleanly', exclusiveCalls, 1)
    eq('reconcile-style check inside runExclusive sees executing === true', storeInsideExclusive, true)
    const hmrRegState = await hmrRegStore.loadState()
    check('escaped registry update records no failedVersion', !hmrRegState.failedVersions['hmr-reg-pkg']?.['1.1.0'])

    // Link update from a leaked timer with real-style hmr.executing also serializes through runExclusive.
    const hmrLinkDir = join(root, 'hmr-link-pkg')
    createLocalBundle(hmrLinkDir, 'hmr-link-pkg', '1.0.0')
    addPackageRoute('hmr-link-pkg', '1.0.1', bundleTarballEntries('hmr-link-pkg', '1.0.1'))
    const linkExclusiveBefore = exclusiveCalls
    const leakedLinkRes = await new Promise((resolveDrive) => {
      hmrExec.run(true, () => {
        setTimeout(() => {
          resolveDrive(applyUpdate({
            ctx: {
              on: () => () => {},
              get(svc) {
                if (svc === 'hmr') return realStyleHmr
                if (svc === 'loader') return { entries: () => [makeVersionEntry('hmr-link-pkg', hmrLinkDir)] }
                return null
              },
            },
            item: { name: 'hmr-link-pkg', title: 'HmrLink', kind: 'link', localDirectory: hmrLinkDir, installed: '1.0.0', latest: '1.0.1', status: 'outdated', enabled: true, hasLocalPatch: false },
            mode: 'manual',
            force: true,
            registry: `http://127.0.0.1:${port}`,
            store: hmrRegStore,
            reloadTimeoutMs: 150,
          }))
        }, 5)
      })
    })
    eq('link update from leaked HMR context succeeds', leakedLinkRes.ok, true)
    eq('link update serialized through hmr.runExclusive instead of bypassing it', exclusiveCalls, linkExclusiveBefore + 1)

    // Even if a host hides hmr.executing and updateBundle still fails with HMR nesting, do not blacklist the version.
    const opaqueHmrCtx = {
      get(svc) {
        if (svc !== 'pluginManager') return null
        return {
          updateBundle: async (name, version) => ({
            from: '1.0.0',
            to: version,
            step: 'remove',
            result: { changed: false, application: 'failed', stage: 'remove', target: name, error: { code: 'operation-error', diagnostic: 'HMR transactions cannot be nested' } },
          }),
        }
      },
    }
    const nestedFailRes = await applyUpdate({
      ctx: opaqueHmrCtx,
      item: { name: 'hmr-reg-pkg', title: 'HmrReg', kind: 'registry', installed: '1.0.0', latest: '1.2.0', status: 'outdated', enabled: true, hasLocalPatch: false },
      mode: 'auto',
      force: false,
      registry: 'http://127.0.0.1:9',
      store: hmrRegStore,
    })
    eq('opaque HMR nesting error returns ok false', nestedFailRes.ok, false)
    eq('opaque HMR nesting error preserves diagnostic', nestedFailRes.reason, 'HMR transactions cannot be nested')
    const opaqueState = await hmrRegStore.loadState()
    check('opaque HMR nesting error is recorded in history', opaqueState.history[0]?.ok === false && opaqueState.history[0]?.reason === 'HMR transactions cannot be nested')
    check('opaque HMR nesting error does not blacklist version in failedVersions', !opaqueState.failedVersions['hmr-reg-pkg']?.['1.2.0'])
  }

  // 6. Client module load & registration contract
  const clientCode = readFileSync(new URL('./lib/client.js', import.meta.url), 'utf8')
  let loadedModule = null
  const mockPrimitives = new Proxy({}, {
    get(_target, prop) {
      return function MockComp(props) { return { type: prop, props } }
    },
  })
  const mockReact = {
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useEffect: () => {},
    useRef: (v) => ({ current: v }),
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
  }
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load({ id, factory }) {
          loadedModule = {
            id,
            exports: factory((spec) => {
              if (spec === 'react') return mockReact
              if (spec === '@deepseek-ai/dsh-client-ui-primitives') return mockPrimitives
              throw new Error('unexpected require: ' + spec)
            }),
          }
        },
      },
    },
    performance: { timeOrigin: Date.now() },
    Date,
    Math,
    String,
    Number,
    Boolean,
    Array,
    Object,
    JSON,
    encodeURIComponent,
    setInterval,
    clearInterval,
  }
  vm.runInNewContext(clientCode, sandbox)
  eq('client module id', loadedModule?.id, 'dsh-upgrade-center')
  check('client exports apply & inject', typeof loadedModule?.exports?.apply === 'function' && Array.isArray(loadedModule?.exports?.inject))

  const registeredTabs = []
  const mockClientCtx = {
    effect(fn) { return fn() },
    locale: {
      register: () => () => {},
      bind: () => (k) => k,
    },
    slots: {
      inject(_slot, fn) { return fn() },
      register(opts, comp) { registeredTabs.push({ opts, comp }); return () => {} },
    },
  }
  loadedModule.exports.apply(mockClientCtx)
  eq('client registers 1 plugins.tab', registeredTabs.length, 1)
  eq('client tab id is upgrade-center', registeredTabs[0]?.opts?.id, 'upgrade-center')
  eq('client tab order is 60', registeredTabs[0]?.opts?.order, 60)
  const rendered = registeredTabs[0].comp({ t: (k) => k, openPackage: () => {} })
  check('UpgradeTab source knows the bundled status', clientCode.includes("item.status === 'bundled'"))
  check('UpgradeTab renders element tree cleanly', Boolean(rendered && rendered.props?.['data-plugin-tab'] === 'upgrade-center'))
} finally {
  if (server) server.close()
  rmSync(root, { recursive: true, force: true })
}

console.log(`dsh-upgrade-center verify: ${passed} passed, ${failures.length} failed`)
if (failures.length > 0) {
  for (const f of failures) console.error('FAIL:', f)
  process.exit(1)
}
