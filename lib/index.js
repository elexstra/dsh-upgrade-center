// dsh-upgrade-center Host half: upstream scan, L2 auto-updater with idle gate & rollback,
// and HTTP API for the Plugins -> Upgrade tab.
import { createReadStream, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { readdir } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { createIdleMonitor } from './idle.js'
import { readJson, readJsonSync } from './json.js'
import { compareVersions } from './semver.js'
import { createUpgradeStore, resolveDshHome } from './store.js'
import { applyUpdate, evaluateUpdateSafety, exitHmrTransaction, fetchVersionManifest, inspectPackageMeta, rollbackPackage } from './updater.js'

const REGISTRY = 'https://registry.npmjs.org'
const CACHE_TTL_MS = 10 * 60 * 1000
const REGISTRY_TIMEOUT_MS = 8000
const CONCURRENCY = 4
const INITIAL_AUTO_DELAY_MS = 45 * 1000
const IDLE_RETRY_MS = 30 * 1000

const MIME_BY_EXT = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
}

async function activeProfileName(dshHome) {
  const desktop = await readJson(join(dshHome, 'desktop-next.json'))
  if (desktop && typeof desktop.active === 'string' && desktop.active) return desktop.active
  try {
    const entries = await readdir(join(dshHome, 'profiles'), { withFileTypes: true })
    const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    if (directories.length === 1) return directories[0]
  } catch {}
  return null
}

async function fetchLatest(name) {
  const url = `${REGISTRY}/${name.replace('/', '%2F')}/latest`
  try {
    const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS) })
    if (response.status === 404) { await response.body?.cancel(); return { status: 'unpublished' } }
    if (!response.ok) { await response.body?.cancel(); return { status: 'error', reason: `registry HTTP ${response.status}` } }
    const body = await response.json()
    return {
      status: 'ok',
      version: typeof body.version === 'string' ? body.version : null,
      deprecated: typeof body.deprecated === 'string' ? body.deprecated : undefined,
      dependencies: body.dependencies && typeof body.dependencies === 'object' ? body.dependencies : {},
      engines: body.engines && typeof body.engines === 'object' ? body.engines : {},
    }
  } catch (error) {
    return { status: 'error', reason: String((error && error.message) || error) }
  }
}

async function mapLimit(items, limit, run) {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      await run(items[index])
    }
  })
  await Promise.all(workers)
}

function profileContextOf(ctx) {
  return typeof ctx?.get === 'function' ? ctx.get('profileContext') : null
}

// Resolve a package name the way dsh-app-boot resolves a profile bundle: the
// installation's node_modules wins over any profile copy (installAnchor first).
// This mirrors App-Boot's physical packageDirFromAnchor probe; the Desktop's
// flat app.asar layout is the intended scope (CLI isolated layouts can differ
// from the runtime's declared-dependency closure).
export function packageDirFromAnchor(anchor, name) {
  if (typeof anchor !== 'string' || !anchor) return null
  let searchPaths = []
  try { searchPaths = createRequire(anchor).resolve.paths(name) ?? [] } catch {}
  for (const searchPath of searchPaths) {
    const candidate = join(searchPath, ...name.split('/'))
    if (existsSync(join(candidate, 'package.json'))) return candidate
  }
  return null
}

// The runtime packages share one release line; a desktop shell's own version is a
// different product and must never answer for engines.dsh.
const DSH_RUNTIME_PACKAGES = new Set(['@deepseek-ai/dsh', '@deepseek-ai/dsh-app-boot'])
const DSH_RUNTIME_LOOKUP = ['dsh', 'dsh-app-boot']

function readManifest(file) {
  const parsed = readJsonSync(file)
  return parsed && typeof parsed === 'object' ? parsed : null
}

function manifestVersion(manifest) {
  return typeof manifest?.version === 'string' && manifest.version ? manifest.version : null
}

export function readDshRuntimeVersion(ctx) {
  const pc = profileContextOf(ctx)
  const anchor = pc?.installAnchor
  if (anchor) {
    const anchored = readManifest(anchor)
    if (anchored && DSH_RUNTIME_PACKAGES.has(anchored.name)) return manifestVersion(anchored)
    // A launcher may anchor at the desktop shell, which bundles the runtime under
    // its own node_modules; engines.dsh describes the runtime, not the shell.
    const scope = join(dirname(anchor), 'node_modules', '@deepseek-ai')
    for (const name of DSH_RUNTIME_LOOKUP) {
      const version = manifestVersion(readManifest(join(scope, name, 'package.json')))
      if (version) return version
    }
  }
  return process.env.DSH_VERSION || null
}

export async function scanProfile(options = {}) {
  const dshHome = options.dshHome || resolveDshHome()
  const store = options.store || createUpgradeStore(join(dshHome, 'upgrade-center'))
  const profile = options.profile || await activeProfileName(dshHome)
  if (!profile) return { ok: false, reason: 'no-profile', checkedAt: new Date().toISOString() }

  const directory = join(dshHome, 'profiles', profile)
  const manifest = await readJson(join(directory, 'package.json'))
  if (!manifest) return { ok: false, reason: 'no-manifest', profile, checkedAt: new Date().toISOString() }

  const [config, state] = await Promise.all([store.loadConfig(), store.loadState()])
  const installAnchor = typeof options.installAnchor === 'string' && options.installAnchor ? options.installAnchor : null
  const latestFetcher = typeof options.fetchLatest === 'function' ? options.fetchLatest : fetchLatest
  const dependencies = manifest.dependencies && typeof manifest.dependencies === 'object' ? manifest.dependencies : {}
  const enabled = new Set(Array.isArray(manifest.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : [])

  const items = []
  const iconMap = new Map()

  for (const [name, spec] of Object.entries(dependencies)) {
    const text = String(spec)
    let kind = 'registry'
    let localDirectory = null
    if (text.startsWith('link:')) { kind = 'link'; localDirectory = resolve(directory, text.slice(5)) }
    else if (text.startsWith('file:')) { kind = 'file'; localDirectory = resolve(directory, text.slice(5)) }
    else if (/^(git\+|git:|github:|https?:|ssh:)/.test(text)) kind = 'git'

    let packageDirectory = localDirectory ?? join(directory, 'node_modules', ...name.split('/'))
    let installationManaged = false
    if (kind === 'registry' && installAnchor) {
      const installedDirectory = packageDirFromAnchor(installAnchor, name)
      if (installedDirectory) {
        packageDirectory = installedDirectory
        installationManaged = true
      }
    }
    const meta = await inspectPackageMeta(packageDirectory, name)
    if (meta.iconFile) iconMap.set(name, meta.iconFile)

    items.push({
      name,
      title: meta.title,
      description: meta.description,
      spec: text,
      kind,
      localDirectory: packageDirectory,
      hasIcon: Boolean(meta.iconFile),
      hasLocalPatch: meta.hasLocalPatch,
      isPrivate: Boolean(meta.manifest?.private),
      installed: typeof meta.manifest?.version === 'string' ? meta.manifest.version : null,
      enabled: enabled.has(name),
      installationManaged,
      latest: null,
      status: 'unknown',
      autoConfigured: Boolean(config.autoPackages[name]),
      _localManifest: meta.manifest,
    })
  }

  await mapLimit(items, CONCURRENCY, async (item) => {
    if (item.isPrivate) {
      item.status = 'unpublished'
      item.autoBlockedReason = 'private-package'
    } else {
      const answer = await latestFetcher(item.name)
      if (answer.status === 'ok') {
        item.latest = answer.version
        if (answer.deprecated) item.deprecated = answer.deprecated
        if (!item.installed) {
          item.status = 'unknown'
        } else {
          const order = compareVersions(item.installed, answer.version)
          if (order === null) item.status = 'unknown'
          else if (order >= 0) item.status = 'current'
          else if (item.installationManaged) {
            item.status = 'bundled'
            item.autoBlockedReason = 'installation'
          } else item.status = 'outdated'
        }
        if (item.status === 'outdated') {
          const safety = evaluateUpdateSafety({
            item,
            localManifest: item._localManifest,
            remoteManifest: { dependencies: answer.dependencies, engines: answer.engines },
            dshVersion: options.dshVersion || null,
            failedVersions: state.failedVersions,
          })
          item.bumpKind = safety.bump
          item.majorBump = safety.majorBump
          item.depsChanged = safety.depsChanged
          item.incompatible = safety.incompatible
          item.failedVersion = safety.failedEntry
          item.autoBlockedReason = safety.autoBlockedReason
        }
      } else if (answer.status === 'unpublished') {
        item.status = 'unpublished'
        item.autoBlockedReason = 'unpublished'
      } else {
        item.status = 'error'
        item.reason = answer.reason
        item.autoBlockedReason = 'error'
      }
    }

    const backups = Array.isArray(state.backups[item.name]) ? state.backups[item.name] : []
    item.lastBackup = backups[0] ? { id: backups[0].id, from: backups[0].from, to: backups[0].to, at: backups[0].at } : null
    item.autoEligible = item.status === 'outdated' && item.autoConfigured && item.autoBlockedReason === null
    item.manualRequired = item.status === 'outdated' && !item.autoEligible
    item.canAutoToggle = item.status !== 'unpublished' && item.status !== 'bundled' && item.kind !== 'git' && !item.hasLocalPatch
    delete item._localManifest
  })

  const rank = { outdated: 0, error: 1, unknown: 2, current: 3, bundled: 4, unpublished: 5 }
  items.sort((left, right) => (rank[left.status] ?? 9) - (rank[right.status] ?? 9) || left.title.localeCompare(right.title, 'zh-Hans-CN'))
  const outdated = items.filter((item) => item.status === 'outdated')

  return {
    ok: true,
    profile,
    directory,
    checkedAt: new Date().toISOString(),
    registry: REGISTRY,
    summary: {
      total: items.length,
      outdated: outdated.length,
      auto: outdated.filter((item) => item.autoEligible).length,
      manual: outdated.filter((item) => item.manualRequired).length,
      autoConfigured: items.filter((item) => item.autoConfigured).length,
      errors: items.filter((item) => item.status === 'error').length,
      unpublished: items.filter((item) => item.status === 'unpublished').length,
      bundled: items.filter((item) => item.status === 'bundled').length,
    },
    items,
    _iconMap: iconMap,
  }
}

async function readRequestJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 65536) throw new Error('request body too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  return JSON.parse(text)
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(payload))
}

export function createUpgradeController(ctx, options = {}) {
  const dshHome = options.dshHome || resolveDshHome()
  const store = createUpgradeStore(join(dshHome, 'upgrade-center'))
  const idleMonitor = createIdleMonitor(ctx)

  let cache = null
  let iconMap = new Map()
  let scanInFlight = null
  let activeTask = null
  let operationQueue = Promise.resolve()
  const autoCooldown = new Map()

  function autoRunReady(item) {
    if (!item?.autoEligible) return false
    const cooldown = autoCooldown.get(item.name)
    return !cooldown || cooldown.latest !== item.latest || cooldown.until <= Date.now()
  }

  async function scan(force = false) {
    if (!force && cache && Date.now() - cache.time < CACHE_TTL_MS) return cache.value
    if (!scanInFlight) {
      scanInFlight = scanProfile({
        dshHome,
        store,
        dshVersion: readDshRuntimeVersion(ctx),
        installAnchor: profileContextOf(ctx)?.installAnchor ?? null,
        fetchLatest: options.fetchLatest,
      })
        .then((raw) => {
          if (raw._iconMap) {
            iconMap = raw._iconMap
            delete raw._iconMap
          }
          cache = { time: Date.now(), value: raw }
          return raw
        })
        .catch((error) => ({
          ok: false,
          reason: 'internal',
          detail: String((error && error.message) || error),
          checkedAt: new Date().toISOString(),
        }))
        .finally(() => { scanInFlight = null })
    }
    return scanInFlight
  }

  async function snapshot(force = false) {
    const [scanResult, config, state] = await Promise.all([
      scan(force),
      store.loadConfig(),
      store.loadState(),
    ])
    const idle = idleMonitor.check({
      idleGraceMs: config.idleGraceMs,
      taskRunning: activeTask !== null,
    })
    return {
      ...scanResult,
      idle,
      config: {
        autoCheckIntervalMs: config.autoCheckIntervalMs,
        idleGraceMs: config.idleGraceMs,
        autoPackages: config.autoPackages,
      },
      activeTask,
      history: state.history,
      updatedClients: state.updatedClients,
    }
  }

  function enqueueTask(taskMeta, fn) {
    const run = operationQueue.then(async () => {
      activeTask = { ...taskMeta, startedAt: new Date().toISOString(), phase: 'starting', detail: '' }
      try {
        return await fn((progress) => {
          if (activeTask) {
            activeTask = { ...activeTask, currentName: progress.name, phase: progress.phase, detail: progress.detail || '' }
          }
        })
      } finally {
        activeTask = null
      }
    })
    operationQueue = run.catch(() => {})
    return run
  }

  async function updateOne(name, { mode = 'manual', force = false } = {}) {
    return enqueueTask({ kind: 'single', target: name, mode }, async (onProgress) => {
      const scanResult = await scan(false)
      if (!scanResult.ok) return { ok: false, reason: scanResult.reason || 'scan-failed' }
      const item = scanResult.items.find((entry) => entry.name === name)
      if (!item) return { ok: false, reason: `package not found in profile: ${name}` }

      const result = await applyUpdate({
        ctx,
        item,
        mode,
        force,
        registry: scanResult.registry || REGISTRY,
        store,
        dshVersion: readDshRuntimeVersion(ctx),
        onProgress,
      })
      await scan(true)
      return result
    })
  }

  async function updateAll({ names = null, mode = 'manual', preScanned = null } = {}) {
    return enqueueTask({ kind: 'batch', mode, completed: 0, total: 0 }, async (onProgress) => {
      const scanResult = preScanned && preScanned.ok ? preScanned : await scan(true)
      if (!scanResult.ok) return { ok: false, reason: scanResult.reason || 'scan-failed' }

      const nameSet = Array.isArray(names) && names.length > 0 ? new Set(names) : null
      const targets = scanResult.items.filter((item) => {
        if (item.status !== 'outdated') return false
        if (nameSet && !nameSet.has(item.name)) return false
        if (mode === 'auto') return item.autoEligible
        // Manual one-click skips unsafe or previously-failed items unless explicitly named.
        if (item.kind === 'git' || item.incompatible) return false
        if (!nameSet && item.autoBlockedReason) return false
        return true
      })

      if (activeTask) activeTask = { ...activeTask, total: targets.length }

      const results = []
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i]
        if (activeTask) activeTask = { ...activeTask, completed: i, total: targets.length }
        let idleCheck = null
        if (mode === 'auto') {
          const config = await store.loadConfig()
          const idle = idleMonitor.check({ idleGraceMs: config.idleGraceMs, taskRunning: false })
          if (!idle.idle) {
            results.push({ name: target.name, title: target.title, ok: false, deferred: true, reason: idle.reason })
            break
          }
          idleCheck = () => idleMonitor.check({ idleGraceMs: config.idleGraceMs, taskRunning: false })
        }
        let res
        try {
          res = await applyUpdate({
            ctx,
            item: target,
            mode,
            force: mode === 'manual' && Boolean(nameSet),
            registry: scanResult.registry || REGISTRY,
            store,
            dshVersion: readDshRuntimeVersion(ctx),
            onProgress,
            idleCheck,
          })
        } catch (error) {
          res = { ok: false, reason: String((error && error.message) || error) }
        }
        results.push({ name: target.name, title: target.title, ...res })
        if (res.deferred) break
      }
      if (activeTask) activeTask = { ...activeTask, completed: targets.length }
      await scan(true)
      return {
        ok: true,
        total: targets.length,
        succeeded: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok && !r.deferred).length,
        deferred: results.filter((r) => r.deferred).length,
        results,
      }
    })
  }

  async function rollbackOne(name) {
    return enqueueTask({ kind: 'rollback', target: name, mode: 'rollback' }, async (onProgress) => {
      const scanResult = await scan(false)
      if (!scanResult.ok) return { ok: false, reason: scanResult.reason || 'scan-failed' }
      const item = scanResult.items.find((entry) => entry.name === name)
      if (!item) return { ok: false, reason: `package not found in profile: ${name}` }
      const res = await rollbackPackage({ ctx, item, store, onProgress })
      await scan(true)
      return res
    })
  }

  async function runAutoCycle() {
    if (activeTask !== null) return
    const config = await store.loadConfig()
    const hasConfigured = Object.values(config.autoPackages).some(Boolean)
    if (!hasConfigured) return

    const scanResult = await scan(true)
    if (!scanResult.ok) return
    const eligible = scanResult.items.filter((item) => autoRunReady(item))
    if (eligible.length === 0) return

    const idle = idleMonitor.check({ idleGraceMs: config.idleGraceMs, taskRunning: false })
    if (!idle.idle) {
      ctx?.logger?.info?.(`dsh-upgrade-center: auto-update deferred (${idle.reason}, activeTurns=${idle.activeTurns})`)
      return
    }

    ctx?.logger?.info?.(`dsh-upgrade-center: starting auto-update for ${eligible.map((i) => i.name).join(', ')}`)
    const outcome = await updateAll({ names: eligible.map((i) => i.name), mode: 'auto', preScanned: scanResult })
    const retryAfterMs = Math.max(60_000, config.autoCheckIntervalMs)
    const byName = new Map(eligible.map((item) => [item.name, item]))
    for (const result of outcome?.results || []) {
      const item = byName.get(result.name)
      if (!item) continue
      if (result.deferred) {
        ctx?.logger?.info?.(`dsh-upgrade-center: auto-update deferred for ${result.name}: ${result.reason || ''}`)
        continue
      }
      if (result.ok) {
        autoCooldown.delete(result.name)
        ctx?.logger?.info?.(`dsh-upgrade-center: auto-update succeeded for ${result.name} ${item.installed} -> ${item.latest}`)
        continue
      }
      autoCooldown.set(result.name, { latest: item.latest, until: Date.now() + retryAfterMs })
      ctx?.logger?.warn?.(`dsh-upgrade-center: auto-update failed for ${result.name}@${item.latest}: ${result.reason || 'unknown'}`)
    }
  }

  function getIconPath(name) {
    return iconMap.get(name) || null
  }

  return {
    store,
    idleMonitor,
    scan,
    snapshot,
    updateOne,
    updateAll,
    rollbackOne,
    runAutoCycle,
    isAutoRunReady: (item) => autoRunReady(item),
    getIconPath,
    isTaskActive: () => activeTask !== null,
  }
}

export function scheduleAutoChecks(ctx, tick, { initialDelayMs = INITIAL_AUTO_DELAY_MS, retryIntervalMs = IDLE_RETRY_MS } = {}) {
  let initialTimer = null
  let loopTimer = null
  exitHmrTransaction(ctx, () => {
    initialTimer = setTimeout(() => {
      void tick()
    }, initialDelayMs)
    loopTimer = setInterval(() => {
      void tick()
    }, retryIntervalMs)
  })
  return () => {
    if (initialTimer) clearTimeout(initialTimer)
    if (loopTimer) clearInterval(loopTimer)
  }
}

export function apply(ctx) {
  const web = ctx.get('webServer')
  if (!web) return

  const controller = createUpgradeController(ctx)

  const register = () => web.register({
    kind: 'prefix',
    path: '/api/upgrade-center',
    handler: async (request, response) => {
      try {
        const parsed = new URL(String(request.url ?? '/api/upgrade-center'), 'http://localhost')
        const pathname = parsed.pathname.replace(/\/+$/, '') || '/api/upgrade-center'
        const method = String(request.method || 'GET').toUpperCase()

        if (method === 'GET' && pathname === '/api/upgrade-center') {
          const force = parsed.searchParams.get('refresh') === '1'
          const value = await controller.snapshot(force)
          return sendJson(response, 200, value)
        }

        if (method === 'GET' && pathname === '/api/upgrade-center/icon') {
          const name = parsed.searchParams.get('name') || ''
          let iconPath = controller.getIconPath(name)
          if (!iconPath) {
            await controller.scan(false)
            iconPath = controller.getIconPath(name)
          }
          if (!iconPath || !existsSync(iconPath)) {
            response.writeHead(404, { 'cache-control': 'no-store' })
            response.end()
            return
          }
          const mime = MIME_BY_EXT[extname(iconPath).toLowerCase()] || 'application/octet-stream'
          response.writeHead(200, { 'content-type': mime, 'cache-control': 'public, max-age=300' })
          createReadStream(iconPath).pipe(response)
          return
        }

        if (method === 'POST' && pathname === '/api/upgrade-center/policy') {
          const body = await readRequestJson(request)
          if (typeof body.name !== 'string' || !body.name) {
            return sendJson(response, 400, { ok: false, reason: 'missing package name' })
          }
          await controller.store.setAutoPackage(body.name, Boolean(body.autoUpdate))
          const value = await controller.snapshot(true)
          return sendJson(response, 200, value)
        }

        if (method === 'POST' && pathname === '/api/upgrade-center/update') {
          const body = await readRequestJson(request)
          if (typeof body.name !== 'string' || !body.name) {
            return sendJson(response, 400, { ok: false, reason: 'missing package name' })
          }
          const outcome = await controller.updateOne(body.name, { mode: 'manual', force: Boolean(body.force) })
          const state = await controller.snapshot(false)
          return sendJson(response, 200, { ...state, lastResult: outcome })
        }

        if (method === 'POST' && pathname === '/api/upgrade-center/update-all') {
          const body = await readRequestJson(request)
          const outcome = await controller.updateAll({
            names: Array.isArray(body.names) ? body.names : null,
            mode: 'manual',
          })
          const state = await controller.snapshot(false)
          return sendJson(response, 200, { ...state, lastBatchResult: outcome })
        }

        if (method === 'POST' && pathname === '/api/upgrade-center/rollback') {
          const body = await readRequestJson(request)
          if (typeof body.name !== 'string' || !body.name) {
            return sendJson(response, 400, { ok: false, reason: 'missing package name' })
          }
          const outcome = await controller.rollbackOne(body.name)
          const state = await controller.snapshot(false)
          return sendJson(response, 200, { ...state, lastResult: outcome })
        }

        if (method === 'POST' && pathname === '/api/upgrade-center/clear-failed') {
          const body = await readRequestJson(request)
          if (typeof body.name !== 'string' || !body.name) {
            return sendJson(response, 400, { ok: false, reason: 'missing package name' })
          }
          await controller.store.clearFailedVersion(body.name, body.version || null)
          const state = await controller.snapshot(true)
          return sendJson(response, 200, state)
        }

        if (method === 'POST' && pathname === '/api/upgrade-center/dismiss-refresh') {
          const body = await readRequestJson(request)
          await controller.store.dismissRefreshNotice(typeof body.beforeMs === 'number' ? body.beforeMs : Date.now())
          const state = await controller.snapshot(false)
          return sendJson(response, 200, state)
        }

        return sendJson(response, 404, { ok: false, reason: 'not-found' })
      } catch (error) {
        sendJson(response, 500, { ok: false, reason: 'internal', detail: String((error && error.message) || error) })
      }
    },
  })

  if (typeof ctx.effect === 'function') ctx.effect(register)
  else register()

  // Background periodic auto-check + idle-gated L2 auto-update scheduler.
  let disposed = false
  let lastCheckAt = 0

  const tick = async () => {
    if (disposed || controller.isTaskActive()) return
    try {
      const config = await controller.store.loadConfig()
      const now = Date.now()
      const needCheck = now - lastCheckAt >= config.autoCheckIntervalMs
      if (needCheck) {
        lastCheckAt = now
        await controller.runAutoCycle()
        return
      }
      // If a previous check found eligible auto-update items waiting on idle, retry when idle.
      const snap = await controller.scan(false)
      if (snap.ok && snap.items?.some((item) => controller.isAutoRunReady(item))) {
        const idle = controller.idleMonitor.check({ idleGraceMs: config.idleGraceMs, taskRunning: false })
        if (idle.idle) {
          await controller.runAutoCycle()
        }
      }
    } catch (error) {
      ctx?.logger?.warn?.(`dsh-upgrade-center: auto-cycle error: ${error?.message || error}`)
    }
  }

  const stopTimers = scheduleAutoChecks(ctx, tick)

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      disposed = true
      stopTimers()
    })
  }
}

export const inject = ['webServer']
