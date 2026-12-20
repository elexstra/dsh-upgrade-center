// Persistent policy config and update state/history store under ~/.dsh/upgrade-center/.
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const DEFAULT_AUTO_CHECK_INTERVAL_MS = 30 * 60 * 1000
export const DEFAULT_IDLE_GRACE_MS = 30 * 1000
export const DEFAULT_AUTO_PACKAGES = { 'dsh-agy-link': true }
const MAX_BACKUPS_PER_PACKAGE = 3
const MAX_HISTORY_ENTRIES = 40

export function resolveDshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  if (process.env.USERPROFILE) return join(process.env.USERPROFILE, '.dsh')
  if (process.env.HOME) return join(process.env.HOME, '.dsh')
  return join(homedir(), '.dsh')
}

async function readJsonSafe(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return null }
}

async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

export function createUpgradeStore(baseDir = join(resolveDshHome(), 'upgrade-center')) {
  const configFile = join(baseDir, 'config.json')
  const stateFile = join(baseDir, 'state.json')
  const cacheRoot = join(baseDir, 'cache')
  const backupRoot = join(baseDir, 'backups')

  let serialize = Promise.resolve()
  const serialized = (fn) => {
    const next = serialize.then(fn, fn)
    serialize = next.catch(() => {})
    return next
  }

  function normalizeConfig(raw) {
    const autoPackages = {}
    if (raw && typeof raw.autoPackages === 'object' && raw.autoPackages !== null) {
      for (const [k, v] of Object.entries(raw.autoPackages)) {
        if (typeof v === 'boolean') autoPackages[k] = v
      }
    } else {
      Object.assign(autoPackages, DEFAULT_AUTO_PACKAGES)
    }
    return {
      version: 1,
      autoCheckIntervalMs: Number.isFinite(raw?.autoCheckIntervalMs) && raw.autoCheckIntervalMs >= 60_000
        ? raw.autoCheckIntervalMs
        : DEFAULT_AUTO_CHECK_INTERVAL_MS,
      idleGraceMs: Number.isFinite(raw?.idleGraceMs) && raw.idleGraceMs >= 0
        ? raw.idleGraceMs
        : DEFAULT_IDLE_GRACE_MS,
      autoPackages,
    }
  }

  function normalizeState(raw) {
    const failedVersions = raw && typeof raw.failedVersions === 'object' && raw.failedVersions !== null ? { ...raw.failedVersions } : {}
    const backups = raw && typeof raw.backups === 'object' && raw.backups !== null ? { ...raw.backups } : {}
    const history = Array.isArray(raw?.history) ? [...raw.history] : []
    const updatedClients = Array.isArray(raw?.updatedClients) ? [...raw.updatedClients] : []
    const dismissedBefore = typeof raw?.dismissedBefore === 'number' ? raw.dismissedBefore : 0
    return { version: 1, failedVersions, backups, history, updatedClients, dismissedBefore }
  }

  async function loadConfig() {
    const existing = await readJsonSafe(configFile)
    if (existing) return normalizeConfig(existing)
    return serialized(async () => {
      const latest = await readJsonSafe(configFile)
      const config = normalizeConfig(latest)
      if (!latest) {
        await writeJsonAtomic(configFile, config).catch(() => {})
      }
      return config
    })
  }

  async function setAutoPackage(name, enabled) {
    return serialized(async () => {
      const config = normalizeConfig(await readJsonSafe(configFile))
      config.autoPackages[name] = Boolean(enabled)
      await writeJsonAtomic(configFile, config)
      return config
    })
  }

  async function loadState() {
    return normalizeState(await readJsonSafe(stateFile))
  }

  async function mutateState(mutator) {
    return serialized(async () => {
      const state = normalizeState(await readJsonSafe(stateFile))
      const result = await mutator(state)
      await writeJsonAtomic(stateFile, state)
      return { state, result }
    })
  }

  async function recordBackup(name, backup) {
    const dropped = []
    await mutateState((state) => {
      const list = Array.isArray(state.backups[name]) ? [...state.backups[name]] : []
      list.unshift(backup)
      while (list.length > MAX_BACKUPS_PER_PACKAGE) {
        const old = list.pop()
        if (old?.dir) dropped.push(old.dir)
      }
      state.backups[name] = list
    })
    for (const dir of dropped) {
      if (existsSync(dir)) await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }

  async function popLatestBackup(name) {
    const { result } = await mutateState((state) => {
      const list = Array.isArray(state.backups[name]) ? [...state.backups[name]] : []
      const latest = list.shift() ?? null
      if (list.length === 0) delete state.backups[name]
      else state.backups[name] = list
      return latest
    })
    return result
  }

  async function recordFailedVersion(name, version, reason) {
    await mutateState((state) => {
      const map = state.failedVersions[name] && typeof state.failedVersions[name] === 'object' ? { ...state.failedVersions[name] } : {}
      map[version] = { at: new Date().toISOString(), reason: String(reason || 'unknown') }
      state.failedVersions[name] = map
    })
  }

  async function clearFailedVersion(name, version) {
    await mutateState((state) => {
      if (!version) {
        delete state.failedVersions[name]
      } else if (state.failedVersions[name]) {
        const map = { ...state.failedVersions[name] }
        delete map[version]
        if (Object.keys(map).length === 0) delete state.failedVersions[name]
        else state.failedVersions[name] = map
      }
    })
  }

  async function recordHistory(entry) {
    await mutateState((state) => {
      state.history.unshift(entry)
      if (state.history.length > MAX_HISTORY_ENTRIES) state.history.length = MAX_HISTORY_ENTRIES
    })
  }

  async function recordClientUpdated(entry) {
    await mutateState((state) => {
      const rest = state.updatedClients.filter((item) => item.name !== entry.name)
      rest.unshift(entry)
      state.updatedClients = rest.slice(0, 20)
    })
  }

  async function dismissRefreshNotice(beforeMs = Date.now()) {
    await mutateState((state) => {
      state.dismissedBefore = Math.max(state.dismissedBefore || 0, beforeMs)
      state.updatedClients = state.updatedClients.filter((item) => (item.atMs ?? 0) > state.dismissedBefore)
    })
  }

  return {
    baseDir,
    configFile,
    stateFile,
    cacheRoot,
    backupRoot,
    loadConfig,
    setAutoPackage,
    loadState,
    recordBackup,
    popLatestBackup,
    recordFailedVersion,
    clearFailedVersion,
    recordHistory,
    recordClientUpdated,
    dismissRefreshNotice,
  }
}
