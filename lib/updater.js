// L2 updater (major versions included): metadata inspection, compatibility guards, backup, HMR-safe swap, canary health check, and rollback.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson, readJsonSync } from './json.js'
import { bumpKind, satisfiesRange } from './semver.js'
import { downloadAndStage, sanitizePackageKey } from './tarball.js'

const FIBER_FAILED = 3
const FIBER_LOADING = 1
const FIBER_ACTIVE = 2
const CLEAN_SYNC_DIRS = new Set(['dist', 'lib', 'assets', 'locale'])
const PRESERVED_DIRS = new Set(['node_modules', '.git'])
const PRESERVED_ROOT_FILES = new Set(['LOCAL-PATCH.md', 'AGENTS.md', 'ROLLBACK.md', 'verify.mjs', 'verify-recall.mjs'])

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

async function sha256FileSafe(file) {
  try { return sha256Buffer(await readFile(file)) } catch { return null }
}

function isInsideDir(dir, candidate) {
  const root = resolve(dir)
  const target = resolve(candidate)
  return target === root || target.startsWith(root + sep)
}

// Path identity for HMR attribution: accepts file URLs, resolves junctions/symlinks when the
// path exists, and folds case on Windows. Unlike isInsideDir this never treats a URL as a path.
function comparablePath(value) {
  if (typeof value !== 'string' || value === '') return null
  let text = value
  if (/^file:/i.test(text)) {
    try { text = fileURLToPath(text) } catch { return null }
  }
  let abs = resolve(text)
  try { abs = realpathSync.native(abs) } catch { /* path may not exist (removed/staged); compare as written */ }
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

function pathIsInside(dir, candidate) {
  const root = comparablePath(dir)
  const target = comparablePath(candidate)
  if (!root || !target) return false
  return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
}

export async function inspectPackageMeta(pkgDir, name) {
  const manifest = await readJson(join(pkgDir, 'package.json'))
  if (!manifest) {
    return {
      manifest: null,
      title: name,
      description: '',
      iconFile: null,
      clientRelPath: null,
      clientHash: null,
      hasLocalPatch: false,
    }
  }
  const zhLocale = await readJson(join(pkgDir, 'locale', 'zh.json'))
  const enLocale = await readJson(join(pkgDir, 'locale', 'en.json'))
  const title = manifest.meta?.title || zhLocale?.meta?.title || enLocale?.meta?.title || manifest.title || name
  const description = manifest.meta?.description || zhLocale?.meta?.description || enLocale?.meta?.description || manifest.description || ''

  let iconFile = null
  const iconCandidates = [
    manifest.meta?.icon,
    manifest.icon,
    './icon.svg',
    './assets/icon.svg',
    './icon.png',
    './assets/icon.png',
  ].filter((item) => typeof item === 'string' && !/^https?:|^data:/i.test(item))
  for (const rel of iconCandidates) {
    const abs = resolve(pkgDir, rel)
    if (isInsideDir(pkgDir, abs) && existsSync(abs)) {
      iconFile = abs
      break
    }
  }

  let clientRelPath = null
  const expClient = manifest.exports?.['./client']
  if (typeof expClient === 'string') clientRelPath = expClient
  else if (expClient && typeof expClient === 'object' && typeof expClient.default === 'string') clientRelPath = expClient.default
  else if (manifest.dsh?.client) {
    if (existsSync(join(pkgDir, 'dist', 'client.js'))) clientRelPath = './dist/client.js'
    else if (existsSync(join(pkgDir, 'lib', 'client.js'))) clientRelPath = './lib/client.js'
  }
  const clientAbs = clientRelPath ? resolve(pkgDir, clientRelPath) : null
  const clientHash = clientAbs && isInsideDir(pkgDir, clientAbs) ? await sha256FileSafe(clientAbs) : null

  return {
    manifest,
    title: String(title),
    description: String(description),
    iconFile,
    clientRelPath,
    clientHash,
    hasLocalPatch: existsSync(join(pkgDir, 'LOCAL-PATCH.md')),
  }
}

function stableDepsEqual(left, right) {
  const a = left && typeof left === 'object' ? left : {}
  const b = right && typeof right === 'object' ? right : {}
  const keysA = Object.keys(a).sort()
  const keysB = Object.keys(b).sort()
  if (keysA.length !== keysB.length) return false
  return keysA.every((key, i) => key === keysB[i] && String(a[key]) === String(b[key]))
}

export function evaluateUpdateSafety({ item, localManifest, remoteManifest, dshVersion, failedVersions }) {
  const failedMap = failedVersions?.[item.name]
  const failedEntry = item.latest && failedMap ? failedMap[item.latest] ?? null : null
  const bump = item.installed && item.latest ? bumpKind(item.installed, item.latest) : null
  const majorBump = bump === 'major'
  const depsChanged = remoteManifest ? !stableDepsEqual(localManifest?.dependencies, remoteManifest.dependencies) : false

  let incompatible = null
  const nodeVersion = process.version.replace(/^v/, '')
  const nodeRange = remoteManifest?.engines?.node
  if (nodeRange && !satisfiesRange(nodeVersion, nodeRange)) {
    incompatible = `Node ${nodeVersion} does not satisfy ${nodeRange}`
  }
  const dshRange = remoteManifest?.engines?.dsh
  if (!incompatible && dshVersion && dshRange && !satisfiesRange(dshVersion, dshRange)) {
    incompatible = `DSH ${dshVersion} does not satisfy ${dshRange}`
  }

  let autoBlockedReason = null
  if (item.status !== 'outdated') autoBlockedReason = item.status
  else if (item.kind === 'git') autoBlockedReason = 'git'
  else if (incompatible) autoBlockedReason = 'incompatible'
  else if (item.hasLocalPatch) autoBlockedReason = 'has-local-patch'
  else if (failedEntry) autoBlockedReason = 'previously-failed'
  // Major bumps are not a gate: they auto-update through the same integrity check, backup, canary health check and rollback path as minor/patch releases.
  else if (item.kind !== 'registry' && depsChanged) autoBlockedReason = 'deps-changed'

  return {
    bump,
    majorBump,
    depsChanged,
    incompatible,
    failedEntry,
    autoBlockedReason,
  }
}

export async function fetchVersionManifest(registry, name, version, timeoutMs = 10_000) {
  const url = `${registry}/${name.replace('/', '%2F')}/${encodeURIComponent(version)}`
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`registry HTTP ${response.status} for ${name}@${version}`)
  }
  return response.json()
}

async function listFilesRelative(dir, prefix = '') {
  const out = []
  let entries
  try { entries = await readdir(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...await listFilesRelative(join(dir, entry.name), rel))
    } else if (entry.isFile()) {
      out.push(rel)
    }
  }
  return out
}

async function createBackup({ targetDir, backupRoot, name, fromVersion, toVersion, stagedFiles, clientHashBefore }) {
  const id = `${fromVersion || 'unknown'}-${Date.now()}`
  const safeName = sanitizePackageKey(name)
  const backupDir = join(backupRoot, safeName, id)
  const filesDir = join(backupDir, 'files')
  await mkdir(filesDir, { recursive: true })

  const stagedSet = new Set(stagedFiles)
  const cleanRoots = new Set()
  for (const rel of stagedFiles) {
    const first = rel.split('/')[0]
    if (CLEAN_SYNC_DIRS.has(first)) cleanRoots.add(first)
  }

  const extraStale = []
  for (const rootDir of cleanRoots) {
    const existing = await listFilesRelative(join(targetDir, rootDir), rootDir)
    for (const rel of existing) {
      if (!stagedSet.has(rel)) extraStale.push(rel)
    }
  }

  const toCopy = new Set([...stagedFiles, ...extraStale, 'package.json'])
  if (existsSync(join(targetDir, 'cordis.patch.yml'))) toCopy.add('cordis.patch.yml')

  const overwritten = []
  const added = []
  const removed = [...extraStale]

  for (const rel of toCopy) {
    const first = rel.split('/')[0]
    if (PRESERVED_DIRS.has(first)) continue
    const src = join(targetDir, ...rel.split('/'))
    if (existsSync(src)) {
      const dest = join(filesDir, ...rel.split('/'))
      await mkdir(dirname(dest), { recursive: true })
      await copyFile(src, dest)
      if (stagedSet.has(rel)) overwritten.push(rel)
    } else if (stagedSet.has(rel)) {
      added.push(rel)
    }
  }

  const meta = {
    id,
    name,
    from: fromVersion,
    to: toVersion,
    at: new Date().toISOString(),
    targetDir,
    overwritten,
    added,
    removed,
    clientHashBefore,
  }
  await writeFile(join(backupDir, 'backup.json'), JSON.stringify(meta, null, 2), 'utf8')
  return { ...meta, dir: backupDir }
}

const HMR_NESTED_TRANSACTION = 'HMR transactions cannot be nested'

function isHmrLockHeldError(error) {
  const message = error && typeof error === 'object' ? error.message : String(error ?? '')
  return typeof message === 'string' && message.includes(HMR_NESTED_TRANSACTION)
}

// dsh-hmr tracks its active transaction with an AsyncLocalStorage instance (`hmr.executing`).
// Reloading a plugin runs its apply() inside that store, so timers or callbacks created there
// would inherit `executing === true` forever and cause later `hmr.runExclusive` calls (such as
// `pluginManager.updateBundle`) to reject with "HMR transactions cannot be nested".
export function exitHmrTransaction(ctx, fn) {
  const hmr = typeof ctx?.get === 'function' ? ctx.get('hmr') : ctx?.hmr
  if (hmr?.executing && typeof hmr.executing.exit === 'function') {
    return hmr.executing.exit(fn)
  }
  return fn()
}

async function runWithHmrLock(ctx, fn) {
  const hmr = typeof ctx?.get === 'function' ? ctx.get('hmr') : ctx?.hmr
  if (!hmr || typeof hmr.runExclusive !== 'function') {
    return fn()
  }
  let started = false
  const operation = () => {
    started = true
    return fn()
  }
  try {
    return await exitHmrTransaction(ctx, () => hmr.runExclusive(operation))
  } catch (error) {
    // Fallback when a host's hmr service does not expose `executing` for explicit exit:
    // the rejection means this async chain inherited the HMR lock, so run the swap directly.
    if (started || !isHmrLockHeldError(error)) throw error
    return operation()
  }
}

function packageEntriesInLoader(ctx, name) {
  const loader = (typeof ctx?.get === 'function' ? ctx.get('loader') : null) ?? ctx?.loader
  if (!loader || typeof loader.entries !== 'function') return []
  const matched = []
  for (const entry of loader.entries()) {
    const modName = entry?.options?.name
    if (typeof modName === 'string' && (modName === name || modName.startsWith(`${name}/`))) {
      matched.push(entry)
    }
  }
  return matched
}

function collectExportTargets(value, out) {
  if (typeof value === 'string') {
    out.push(value)
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      if (key === './client' || key === './package.json' || key.startsWith('./locale')) continue
      collectExportTargets(nested, out)
    }
  }
}

function collectEntryTargets(targetDir, manifest) {
  if (!manifest || typeof manifest !== 'object') return []
  const raw = []
  if (typeof manifest.main === 'string') raw.push(manifest.main)
  if (typeof manifest.exports === 'string') raw.push(manifest.exports)
  else if (manifest.exports && typeof manifest.exports === 'object') {
    if (manifest.exports['.'] !== undefined) collectExportTargets(manifest.exports['.'], raw)
    else collectExportTargets(manifest.exports, raw)
  }
  const seen = new Set()
  const root = resolve(targetDir)
  for (const spec of raw) {
    if (!spec || /[*?]/.test(spec)) continue
    const abs = resolve(targetDir, spec)
    if (!isInsideDir(root, abs)) continue
    const rel = relative(root, abs).replace(/\\/g, '/')
    if (rel && rel !== '.' && !seen.has(rel)) seen.add(rel)
  }
  return [...seen]
}

function resolveClientRelPath(manifest, pkgDir) {
  const expClient = manifest?.exports?.['./client']
  if (typeof expClient === 'string') return expClient.replace(/^\.\//, '')
  if (expClient && typeof expClient === 'object' && typeof expClient.default === 'string') {
    return expClient.default.replace(/^\.\//, '')
  }
  if (manifest?.dsh?.client) {
    if (existsSync(join(pkgDir, 'dist', 'client.js'))) return 'dist/client.js'
    if (existsSync(join(pkgDir, 'lib', 'client.js'))) return 'lib/client.js'
  }
  return null
}

function collectServerCodeRelPaths(targetDir, manifest, candidates) {
  const clientRel = resolveClientRelPath(manifest, targetDir)
  const out = new Set()
  for (const rel of candidates) {
    const clean = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '')
    if (!clean || !/\.(mjs|cjs|js)$/i.test(clean)) continue
    if (clientRel && clean === clientRel) continue
    out.add(clean)
  }
  return [...out]
}

async function hashFilesMap(targetDir, relFiles) {
  const map = new Map()
  for (const rel of relFiles) {
    map.set(rel, await sha256FileSafe(join(targetDir, ...rel.split('/'))))
  }
  return map
}

function mapsDiffer(beforeMap, afterMap) {
  const keys = new Set([...beforeMap.keys(), ...afterMap.keys()])
  for (const key of keys) {
    if ((beforeMap.get(key) ?? null) !== (afterMap.get(key) ?? null)) return true
  }
  return false
}

function snapshotLoaderEntries(ctx, name) {
  return packageEntriesInLoader(ctx, name).map((entry) => ({
    entry,
    fiber: entry?.fiber,
    moduleNamespace: entry?.moduleNamespace,
  }))
}

function classifyEntryReload(beforeEntries, entries) {
  let reloaded = false
  let rolledBack = false
  for (const before of beforeEntries) {
    // Without a recorded namespace we cannot tell a fresh fiber from an HMR rollback.
    if (!before?.entry || before.moduleNamespace === undefined) continue
    const name = before.entry.options?.name
    const current = entries.find((entry) => entry?.options?.name === name) ?? before.entry
    if (current?.fiber === before.fiber) continue
    if (current?.moduleNamespace !== before.moduleNamespace) {
      const state = current?.fiber?.state
      if ((state === FIBER_ACTIVE || state === FIBER_LOADING) && !current?.fiber?.error) reloaded = true
    } else {
      rolledBack = true
    }
  }
  return { reloaded, rolledBack }
}

export function reloadMatchesBundle(reloads, targetDir) {
  // dsh-hmr emits hmr/reload after every reload pass, even with an empty map (nothing was
  // reloaded), so an empty or unattributable payload is not evidence for this bundle.
  if (!(reloads instanceof Map) || reloads.size === 0) return false
  for (const info of reloads.values()) {
    if (info && typeof info.filename === 'string' && pathIsInside(targetDir, info.filename)) {
      return true
    }
  }
  return false
}

function beginReloadWatch(ctx, targetDir, options = {}) {
  let sawReload = false
  let onMatched = null
  let off = null
  let pollTimer = null
  const isReloaded = typeof options.isReloaded === 'function' ? options.isReloaded : null
  const reloadedNow = () => {
    if (!isReloaded) return false
    try { return Boolean(isReloaded()) } catch { return false }
  }
  if (typeof ctx?.on === 'function') {
    off = ctx.on('hmr/reload', (reloads) => {
      if (!reloadMatchesBundle(reloads, targetDir)) return
      sawReload = true
      if (onMatched) onMatched()
    })
  }
  const stopPoll = () => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }
  const dispose = () => {
    onMatched = null
    stopPoll()
    if (typeof off === 'function') {
      const fn = off
      off = null
      fn()
    }
  }
  const settle = async (mode, timeoutMs) => {
    let entryIdentity = false
    let timeout = false
    let first = null
    const note = (source) => { if (!first) first = source }
    // Entry identity is only ever read through classifyEntryReload (via isReloaded), never
    // re-derived here, so both criteria share one definition with the health check.
    const checkIdentity = () => {
      if (entryIdentity) return true
      if (reloadedNow()) {
        entryIdentity = true
        note('identity')
        return true
      }
      return false
    }
    const evidence = () => ({
      mode,
      hmrEvent: sawReload,
      entryIdentity,
      timeout,
      first: first || 'none',
      reloaded: sawReload,
    })
    try {
      if (mode === 'none') {
        await new Promise((r) => setTimeout(r, 400))
        if (sawReload) note('event')
        checkIdentity()
        return evidence()
      }
      if (sawReload) note('event')
      else if (!checkIdentity()) {
        const waitMs = typeof timeoutMs === 'number' ? timeoutMs : mode === 'entry' ? 8000 : 1500
        await new Promise((resolveDone) => {
          let timer = null
          let settled = false
          const done = (source) => {
            if (settled) return
            settled = true
            note(source)
            if (source === 'timeout') timeout = true
            if (timer) clearTimeout(timer)
            stopPoll()
            onMatched = null
            resolveDone()
          }
          onMatched = () => done('event')
          timer = setTimeout(() => done('timeout'), waitMs)
          if (isReloaded) {
            pollTimer = setInterval(() => {
              if (sawReload) done('event')
              else if (checkIdentity()) done('identity')
            }, 50)
            if (sawReload) done('event')
            else if (checkIdentity()) done('identity')
          }
        })
      }
      const postSettleMs = mode === 'entry' || sawReload ? 1200 : 400
      await new Promise((r) => setTimeout(r, postSettleMs))
      if (sawReload) note('event')
      checkIdentity()
      return evidence()
    } finally {
      dispose()
    }
  }
  return { settle, dispose, hasReloaded: () => sawReload }
}

async function verifyBundleHealth({ ctx, targetDir, name, enabled, hadMainEntries, expectEntryReload, reloaded, reload = null, beforeEntries = [] }) {
  const pkg = await readJson(join(targetDir, 'package.json'))
  if (!pkg || pkg.name !== name) {
    return { ok: false, reason: 'updated package.json is unreadable or mismatched' }
  }
  for (const rel of collectEntryTargets(targetDir, pkg)) {
    const abs = join(targetDir, ...rel.split('/'))
    if (!existsSync(abs)) {
      return { ok: false, reason: `updated entry file missing: ${rel}` }
    }
  }
  const entries = packageEntriesInLoader(ctx, name)
  for (const entry of entries) {
    const state = entry?.fiber?.state
    if (state === FIBER_FAILED || entry?.fiber?.error) {
      const msg = entry.fiber?.error?.message || String(entry.fiber?.error || 'fiber failed')
      return { ok: false, reason: `plugin fiber failed after reload: ${msg}` }
    }
  }
  const entryEvidence = classifyEntryReload(beforeEntries, entries)
  if (entryEvidence.rolledBack) {
    return { ok: false, reason: 'plugin hot reload failed and dsh-hmr rolled back in memory' }
  }
  if (expectEntryReload && !reloaded && !entryEvidence.reloaded) {
    return { ok: false, reason: 'plugin hot reload did not complete (hmr rolled back or timed out)' }
  }
  if (enabled && hadMainEntries && entries.length > 0) {
    const deadline = Date.now() + 3000
    while (entries.some((e) => e?.fiber?.state === FIBER_LOADING) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200))
    }
    for (const entry of entries) {
      if (entry?.fiber?.state === FIBER_FAILED || entry?.fiber?.error) {
        return { ok: false, reason: `plugin fiber failed: ${entry.fiber?.error?.message || 'failed'}` }
      }
    }
    if (!entries.some((e) => e?.fiber?.state === FIBER_ACTIVE)) {
      return { ok: false, reason: 'enabled plugin did not return to active state' }
    }
  }
  return { ok: true, reload }
}

async function applyStagedFiles({ stageDir, targetDir, stagedFiles, removedFiles, preserveMeta }) {
  for (const rel of removedFiles) {
    const first = rel.split('/')[0]
    if (PRESERVED_DIRS.has(first) || PRESERVED_ROOT_FILES.has(rel)) continue
    const dest = join(targetDir, ...rel.split('/'))
    if (isInsideDir(targetDir, dest)) {
      await rm(dest, { force: true }).catch(() => {})
    }
  }

  for (const rel of stagedFiles) {
    const first = rel.split('/')[0]
    if (PRESERVED_DIRS.has(first) || PRESERVED_ROOT_FILES.has(rel)) continue
    const src = join(stageDir, ...rel.split('/'))
    const dest = join(targetDir, ...rel.split('/'))
    if (!isInsideDir(targetDir, dest)) continue
    await mkdir(dirname(dest), { recursive: true })
    if (rel === 'package.json' && preserveMeta) {
      const nextPkg = await readJson(src)
      if (nextPkg && !nextPkg.meta) {
        nextPkg.meta = preserveMeta
        await writeFile(dest, `${JSON.stringify(nextPkg, null, 2)}\n`, 'utf8')
        continue
      }
    }
    await copyFile(src, dest)
  }
}

export async function restoreFromBackup(backup) {
  const manifest = backup.overwritten ? backup : readJsonSync(join(backup.dir, 'backup.json'))
  if (!manifest) throw new Error('backup manifest missing')
  const filesDir = join(backup.dir, 'files')
  const targetDir = manifest.targetDir

  for (const rel of manifest.added || []) {
    const dest = join(targetDir, ...rel.split('/'))
    if (isInsideDir(targetDir, dest)) {
      await rm(dest, { force: true }).catch(() => {})
    }
  }

  const restoreList = new Set([...(manifest.overwritten || []), ...(manifest.removed || [])])
  for (const rel of restoreList) {
    const src = join(filesDir, ...rel.split('/'))
    const dest = join(targetDir, ...rel.split('/'))
    if (existsSync(src) && isInsideDir(targetDir, dest)) {
      await mkdir(dirname(dest), { recursive: true })
      await copyFile(src, dest)
    }
  }
}

async function rollbackFailedUpdate({ ctx, store, item, backup, entryTargetsBefore, targetDir, enabled, hadMainEntries, reloadTimeoutMs, mode, reason, onProgress }) {
  if (typeof onProgress === 'function') onProgress({ name: item.name, phase: 'rolling-back', detail: reason })
  const rollbackWatch = beginReloadWatch(ctx, targetDir)
  try {
    await runWithHmrLock(ctx, async () => {
      await restoreFromBackup(backup)
    })
    const hmr = typeof ctx?.get === 'function' ? ctx.get('hmr') : ctx?.hmr
    const rollbackMode = hmr && enabled && hadMainEntries && entryTargetsBefore.length > 0 ? 'entry' : 'none'
    await rollbackWatch.settle(rollbackMode, Math.min(reloadTimeoutMs ?? 5000, 5000))
  } catch {
    // Best-effort restore already attempted; continue to cleanup and record failure.
  } finally {
    rollbackWatch.dispose()
  }
  const popped = await store.popLatestBackup(item.name)
  if (popped?.dir) await rm(popped.dir, { recursive: true, force: true }).catch(() => {})
  await store.recordFailedVersion(item.name, item.latest, reason)
  await store.recordHistory({
    name: item.name,
    title: item.title,
    from: item.installed,
    to: item.latest,
    at: new Date().toISOString(),
    mode,
    ok: false,
    rolledBack: true,
    reason,
  })
}

export async function applyUpdate({ ctx, item, mode = 'manual', force = false, registry, store, dshVersion, onProgress, idleCheck, reloadTimeoutMs }) {
  const step = (phase, detail = '') => {
    if (typeof onProgress === 'function') onProgress({ name: item.name, phase, detail })
  }

  if (item.installationManaged) {
    return { ok: false, reason: 'provided by the DSH installation; update DSH to upgrade this package' }
  }
  if (item.status !== 'outdated' || !item.latest) {
    return { ok: false, reason: 'no newer version available' }
  }
  if (item.isPrivate || item.autoBlockedReason === 'private-package') {
    return { ok: false, reason: 'private package cannot be updated from npm' }
  }
  if (item.kind === 'git') {
    return { ok: false, reason: 'git-sourced packages must be updated from the plugin detail page' }
  }

  if (item.kind === 'registry') {
    const recordFailure = async (reason) => {
      await store.recordHistory({
        name: item.name,
        title: item.title,
        from: item.installed,
        to: item.latest,
        at: new Date().toISOString(),
        mode,
        ok: false,
        rolledBack: false,
        reason,
      }).catch(() => {})
      return { ok: false, rolledBack: false, reason }
    }
    const pm = typeof ctx?.get === 'function' ? ctx.get('pluginManager') : ctx?.pluginManager
    if (!pm || typeof pm.updateBundle !== 'function') {
      return recordFailure('pluginManager service unavailable')
    }
    if (!force && item.autoBlockedReason) {
      return { ok: false, reason: `blocked: ${item.autoBlockedReason}` }
    }
    if (mode === 'auto' && item.autoBlockedReason) {
      return { ok: false, reason: `blocked: ${item.autoBlockedReason}` }
    }

    const beforeMeta = item.localDirectory ? await inspectPackageMeta(item.localDirectory, item.name) : null
    if (beforeMeta?.manifest?.private === true) {
      return { ok: false, reason: 'private package cannot be updated from npm' }
    }
    step('installing', `${item.installed} → ${item.latest}`)
    let outcome
    try {
      outcome = await exitHmrTransaction(ctx, () => pm.updateBundle(item.name, item.latest))
    } catch (error) {
      return recordFailure(String(error?.message || error))
    }
    const app = outcome?.result?.application
    if (app === 'applied' || app === 'restart-required') {
      const afterMeta = item.localDirectory ? await inspectPackageMeta(item.localDirectory, item.name) : null
      const clientChanged = Boolean(beforeMeta?.clientHash && afterMeta?.clientHash && beforeMeta.clientHash !== afterMeta.clientHash)
      if (clientChanged) {
        await store.recordClientUpdated({
          name: item.name,
          title: item.title,
          from: item.installed,
          to: item.latest,
          at: new Date().toISOString(),
          atMs: Date.now(),
        })
      }
      await store.clearFailedVersion(item.name, item.latest)
      await store.recordHistory({
        name: item.name,
        title: item.title,
        from: item.installed,
        to: item.latest,
        at: new Date().toISOString(),
        mode,
        ok: true,
        rolledBack: false,
        clientChanged,
        restartRequired: app === 'restart-required',
      })
      return { ok: true, from: item.installed, to: item.latest, clientChanged, restartRequired: app === 'restart-required' }
    }

    const fallbackReason = app === 'overridden'
      ? 'update overridden by another operation'
      : app === 'cancelled' ? 'update cancelled' : 'update failed'
    const diag = outcome?.result?.error?.diagnostic || outcome?.result?.error?.code || fallbackReason
    const rolledBack = outcome?.restore !== undefined && outcome.restore.application !== 'failed'
    if (app === 'failed' && !isHmrLockHeldError(diag)) await store.recordFailedVersion(item.name, item.latest, diag)
    await store.recordHistory({
      name: item.name,
      title: item.title,
      from: item.installed,
      to: item.latest,
      at: new Date().toISOString(),
      mode,
      ok: false,
      rolledBack,
      reason: diag,
    })
    return { ok: false, rolledBack, reason: diag }
  }

  // link: or file: bundle update path (L2 artifact swap + HMR + canary + auto-rollback)
  const targetDir = item.localDirectory
  if (!targetDir || !existsSync(targetDir)) {
    return { ok: false, reason: 'local package directory not found' }
  }

  const beforeMeta = await inspectPackageMeta(targetDir, item.name)
  if (!beforeMeta.manifest) {
    return { ok: false, reason: 'local package.json unreadable' }
  }
  if (beforeMeta.manifest.private === true) {
    return { ok: false, reason: 'private package cannot be updated from npm' }
  }

  step('checking', `${item.name}@${item.latest}`)
  let remoteManifest
  try {
    remoteManifest = await fetchVersionManifest(registry, item.name, item.latest)
  } catch (error) {
    return { ok: false, reason: String(error?.message || error) }
  }
  const state = await store.loadState()
  const safety = evaluateUpdateSafety({
    item,
    localManifest: beforeMeta.manifest,
    remoteManifest,
    dshVersion,
    failedVersions: state.failedVersions,
  })

  // An engine range is a declaration, not a runtime fact: a plugin that already runs here can
  // be newer than the range it declares. Manual force may cross it; auto-update never does.
  if (safety.incompatible && (mode === 'auto' || !force)) {
    return { ok: false, reason: safety.incompatible }
  }
  if ((!force && safety.autoBlockedReason) || (mode === 'auto' && safety.autoBlockedReason)) {
    return { ok: false, reason: `requires confirmation: ${safety.autoBlockedReason}` }
  }

  step('downloading', `${item.latest}`)
  let staged
  try {
    staged = await downloadAndStage({
      name: item.name,
      version: item.latest,
      tarballUrl: remoteManifest.dist?.tarball,
      integrity: remoteManifest.dist?.integrity,
      shasum: remoteManifest.dist?.shasum,
      cacheRoot: store.cacheRoot,
    })
  } catch (error) {
    return { ok: false, reason: String(error?.message || error) }
  }

  if (typeof idleCheck === 'function') {
    const postDownloadIdle = idleCheck()
    if (postDownloadIdle && !postDownloadIdle.idle) {
      return { ok: false, deferred: true, reason: postDownloadIdle.reason }
    }
  }

  step('backing-up', `${item.installed}`)
  const backup = await createBackup({
    targetDir,
    backupRoot: store.backupRoot,
    name: item.name,
    fromVersion: item.installed,
    toVersion: item.latest,
    stagedFiles: staged.files,
    clientHashBefore: beforeMeta.clientHash,
  })
  await store.recordBackup(item.name, {
    id: backup.id,
    from: backup.from,
    to: backup.to,
    at: backup.at,
    dir: backup.dir,
  })

  const stagedPkgManifest = await readJson(join(staged.stageDir, 'package.json'))
  const candidateEntryTargets = [...new Set([
    ...collectEntryTargets(targetDir, beforeMeta.manifest),
    ...collectEntryTargets(targetDir, stagedPkgManifest || remoteManifest),
  ])]
  const entryHashesBefore = await hashFilesMap(targetDir, candidateEntryTargets)
  const serverCandidates = collectServerCodeRelPaths(targetDir, beforeMeta.manifest, [
    ...candidateEntryTargets,
    ...staged.files,
    ...backup.removed,
  ])
  const serverHashesBefore = await hashFilesMap(targetDir, serverCandidates)
  const patchHashBefore = await sha256FileSafe(join(targetDir, 'cordis.patch.yml'))
  const beforeEntries = snapshotLoaderEntries(ctx, item.name)
  const hadMainEntries = beforeEntries.length > 0

  const reloadWatch = beginReloadWatch(ctx, targetDir, {
    isReloaded: () => classifyEntryReload(beforeEntries, packageEntriesInLoader(ctx, item.name)).reloaded,
  })
  step('replacing', `${item.installed} → ${item.latest}`)
  try {
    await runWithHmrLock(ctx, async () => {
      await applyStagedFiles({
        stageDir: staged.stageDir,
        targetDir,
        stagedFiles: staged.files,
        removedFiles: backup.removed,
        preserveMeta: beforeMeta.manifest.meta,
      })
    })
  } catch (error) {
    reloadWatch.dispose()
    const reason = `file replacement failed: ${error?.message || error}`
    await rollbackFailedUpdate({
      ctx,
      store,
      item,
      backup,
      entryTargetsBefore: candidateEntryTargets,
      targetDir,
      enabled: item.enabled,
      hadMainEntries,
      reloadTimeoutMs,
      mode,
      reason,
      onProgress,
    })
    return { ok: false, rolledBack: true, reason }
  }

  let health
  let afterMeta
  let patchHashAfter
  let reloadEvidence = null
  try {
    afterMeta = await inspectPackageMeta(targetDir, item.name)
    const entryTargetsAfter = collectEntryTargets(targetDir, afterMeta.manifest)
    const allEntryTargets = [...new Set([...candidateEntryTargets, ...entryTargetsAfter])]
    const entryHashesAfter = await hashFilesMap(targetDir, allEntryTargets)
    const allServerTargets = collectServerCodeRelPaths(targetDir, afterMeta.manifest, [...serverCandidates, ...allEntryTargets])
    const serverHashesAfter = await hashFilesMap(targetDir, allServerTargets)
    patchHashAfter = await sha256FileSafe(join(targetDir, 'cordis.patch.yml'))

    const hmr = typeof ctx?.get === 'function' ? ctx.get('hmr') : ctx?.hmr
    const entryChanged = mapsDiffer(entryHashesBefore, entryHashesAfter)
    const codeChanged = mapsDiffer(serverHashesBefore, serverHashesAfter)
    const reloadMode = hmr && item.enabled && hadMainEntries
      ? (entryChanged ? 'entry' : codeChanged ? 'submodule' : 'none')
      : 'none'

    step('reloading', item.latest)
    reloadEvidence = await reloadWatch.settle(reloadMode, reloadTimeoutMs)

    health = await verifyBundleHealth({
      ctx,
      targetDir,
      name: item.name,
      enabled: item.enabled,
      hadMainEntries,
      expectEntryReload: reloadMode === 'entry',
      reloaded: reloadEvidence.reloaded,
      reload: reloadEvidence,
      beforeEntries,
    })
  } finally {
    reloadWatch.dispose()
  }

  if (!health.ok) {
    step('rolling-back', health.reason)
    await rollbackFailedUpdate({
      ctx,
      store,
      item,
      backup,
      entryTargetsBefore: candidateEntryTargets,
      targetDir,
      enabled: item.enabled,
      hadMainEntries,
      reloadTimeoutMs,
      mode,
      reason: health.reason,
      onProgress,
    })
    return { ok: false, rolledBack: true, reason: health.reason, reload: reloadEvidence }
  }

  const clientChanged = Boolean(afterMeta.clientHash && beforeMeta.clientHash !== afterMeta.clientHash)
  const restartRequired = Boolean(patchHashBefore !== patchHashAfter)
  if (clientChanged) {
    await store.recordClientUpdated({
      name: item.name,
      title: afterMeta.title || item.title,
      from: item.installed,
      to: item.latest,
      at: new Date().toISOString(),
      atMs: Date.now(),
    })
  }
  await store.clearFailedVersion(item.name, item.latest)
  // One evidence object computed at settle time: the history entry and the caller-facing
  // result share this reference instead of each recomputing the reload outcome.
  const reload = health.reload
  await store.recordHistory({
    name: item.name,
    title: afterMeta.title || item.title,
    from: item.installed,
    to: item.latest,
    at: new Date().toISOString(),
    mode,
    ok: true,
    rolledBack: false,
    clientChanged,
    restartRequired,
    reload,
  })

  return {
    ok: true,
    from: item.installed,
    to: item.latest,
    clientChanged,
    restartRequired,
    reload,
  }
}

export async function rollbackPackage({ ctx, item, store, onProgress, reloadTimeoutMs }) {
  const backup = await store.popLatestBackup(item.name)
  if (!backup) return { ok: false, reason: 'no backup available for this plugin' }

  if (typeof onProgress === 'function') {
    onProgress({ name: item.name, phase: 'rolling-back', detail: `${backup.from}` })
  }

  const targetDir = item.localDirectory
  const beforeMeta = targetDir ? await inspectPackageMeta(targetDir, item.name) : null
  const entryTargets = targetDir && beforeMeta?.manifest ? collectEntryTargets(targetDir, beforeMeta.manifest) : []
  const entryHashesBefore = targetDir ? await hashFilesMap(targetDir, entryTargets) : new Map()
  const serverTargets = targetDir && beforeMeta?.manifest ? collectServerCodeRelPaths(targetDir, beforeMeta.manifest, [...entryTargets, ...(backup.overwritten || []), ...(backup.removed || [])]) : []
  const serverHashesBefore = targetDir ? await hashFilesMap(targetDir, serverTargets) : new Map()
  const hadMainEntries = packageEntriesInLoader(ctx, item.name).length > 0

  const reloadWatch = beginReloadWatch(ctx, targetDir || '')
  try {
    await runWithHmrLock(ctx, async () => {
      await restoreFromBackup(backup)
    })

    const afterMeta = targetDir ? await inspectPackageMeta(targetDir, item.name) : null
    const allEntryTargets = targetDir ? [...new Set([...entryTargets, ...collectEntryTargets(targetDir, afterMeta?.manifest)])] : []
    const entryHashesAfter = targetDir ? await hashFilesMap(targetDir, allEntryTargets) : new Map()
    const serverHashesAfter = targetDir ? await hashFilesMap(targetDir, serverTargets) : new Map()
    const hmr = typeof ctx?.get === 'function' ? ctx.get('hmr') : ctx?.hmr
    const entryChanged = mapsDiffer(entryHashesBefore, entryHashesAfter)
    const codeChanged = mapsDiffer(serverHashesBefore, serverHashesAfter)
    const reloadMode = hmr && item.enabled && hadMainEntries
      ? (entryChanged ? 'entry' : codeChanged ? 'submodule' : 'none')
      : 'none'
    await reloadWatch.settle(reloadMode, reloadTimeoutMs ?? 5000)

    const clientChanged = Boolean(beforeMeta?.clientHash && afterMeta?.clientHash && beforeMeta.clientHash !== afterMeta.clientHash)
    if (clientChanged) {
      await store.recordClientUpdated({
        name: item.name,
        title: item.title,
        from: backup.to,
        to: backup.from,
        at: new Date().toISOString(),
        atMs: Date.now(),
      })
    }
    const rolledBackVersion = item.installed || backup.to
    if (rolledBackVersion && rolledBackVersion !== backup.from) {
      await store.recordFailedVersion(item.name, rolledBackVersion, 'manual-rollback')
    }
    await store.recordHistory({
      name: item.name,
      title: item.title,
      from: rolledBackVersion,
      to: backup.from,
      at: new Date().toISOString(),
      mode: 'rollback',
      ok: true,
      rolledBack: true,
      clientChanged,
    })
    return { ok: true, restored: backup.from, clientChanged }
  } finally {
    reloadWatch.dispose()
  }
}
