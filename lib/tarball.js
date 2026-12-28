// Pure Node npm tarball downloader, SRI/shasum verifier, and safe ustar/PAX extractor.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { readJson } from './json.js'

const MAX_ENTRIES = 5000
const MAX_UNPACKED_BYTES = 128 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 30_000
const DOWNLOAD_TOTAL_TIMEOUT_MS = 10 * 60 * 1000
const SUPPORTED_SRI = new Set(['sha512', 'sha384', 'sha256'])

export function sanitizePackageKey(name) {
  return String(name).replace(/\//g, '__').replace(/[^a-zA-Z0-9@._-]/g, '_')
}

export function verifyIntegrity(buffer, integrity, shasum) {
  if (typeof integrity === 'string' && integrity.trim() !== '') {
    const tokens = integrity.trim().split(/\s+/)
    let lastMismatchAlg = null
    for (const token of tokens) {
      const dash = token.indexOf('-')
      if (dash <= 0) continue
      const alg = token.slice(0, dash).toLowerCase()
      const expected = token.slice(dash + 1)
      if (!SUPPORTED_SRI.has(alg)) continue
      const actual = createHash(alg).update(buffer).digest('base64')
      if (actual === expected) return { algorithm: alg, digest: actual }
      lastMismatchAlg = alg
    }
    if (lastMismatchAlg) throw new Error(`tarball ${lastMismatchAlg} integrity mismatch`)
  }
  if (typeof shasum === 'string' && /^[0-9a-f]{40}$/i.test(shasum.trim())) {
    const actual = createHash('sha1').update(buffer).digest('hex')
    if (actual === shasum.trim().toLowerCase()) return { algorithm: 'sha1', digest: actual }
    throw new Error('tarball sha1 shasum mismatch')
  }
  throw new Error('tarball missing dist.integrity and dist.shasum')
}

function readTarString(buf, start, length) {
  const slice = buf.subarray(start, start + length)
  const nul = slice.indexOf(0)
  return (nul >= 0 ? slice.subarray(0, nul) : slice).toString('utf8')
}

function readTarNumber(buf, start, length) {
  if ((buf[start] & 0x80) !== 0) {
    let val = 0
    for (let i = 1; i < length; i += 1) val = val * 256 + buf[start + i]
    return val
  }
  const text = readTarString(buf, start, length).trim()
  if (!text) return 0
  const parsed = parseInt(text, 8)
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error('invalid tar numeric header')
  return parsed
}

function parsePaxRecords(buf) {
  const records = Object.create(null)
  let offset = 0
  while (offset < buf.length) {
    const space = buf.indexOf(0x20, offset)
    if (space <= offset) break
    const len = Number(buf.subarray(offset, space).toString('ascii'))
    if (!Number.isInteger(len) || len <= 0 || offset + len > buf.length) break
    const record = buf.subarray(space + 1, offset + len).toString('utf8')
    const eq = record.indexOf('=')
    if (eq > 0) {
      records[record.slice(0, eq)] = record.slice(eq + 1).replace(/\n$/, '')
    }
    offset += len
  }
  return records
}

function normalizeTarEntryPath(rawPath) {
  const normalized = rawPath.replace(/\\/g, '/')
  const withoutPrefix = normalized.startsWith('./') ? normalized.slice(2) : normalized
  const stripped = withoutPrefix.startsWith('package/') ? withoutPrefix.slice('package/'.length) : withoutPrefix
  if (!stripped || stripped === '.') return null
  if (stripped.startsWith('/') || /^[A-Za-z]:/.test(stripped) || /[\0-\x1f]/.test(stripped)) {
    throw new Error(`unsafe tar path: ${rawPath}`)
  }
  const clean = posix.normalize(stripped)
  if (clean === '..' || clean.startsWith('../') || clean.includes('/../') || clean === '.') {
    throw new Error(`path traversal in tar entry: ${rawPath}`)
  }
  return clean
}

export function parseTar(tarBuffer) {
  const files = new Map()
  let offset = 0
  let totalBytes = 0
  let paxGlobal = {}
  let paxNext = null
  let gnuLongName = null

  while (offset + 512 <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + 512)
    offset += 512
    if (header.every((byte) => byte === 0)) break

    const namePart = readTarString(header, 0, 100)
    const prefixPart = readTarString(header, 345, 155)
    const typeFlag = String.fromCharCode(header[156] || 48)
    const sizeRaw = readTarNumber(header, 124, 12)
    const size = paxNext?.size !== undefined ? Number(paxNext.size) : paxGlobal.size !== undefined ? Number(paxGlobal.size) : sizeRaw
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('invalid tar entry size')
    if (offset + size > tarBuffer.length) throw new Error('truncated tar archive')

    const body = tarBuffer.subarray(offset, offset + size)
    const padded = Math.ceil(size / 512) * 512
    offset += padded

    if (typeFlag === 'g') {
      paxGlobal = { ...paxGlobal, ...parsePaxRecords(body) }
      continue
    }
    if (typeFlag === 'x') {
      paxNext = parsePaxRecords(body)
      continue
    }
    if (typeFlag === 'L') {
      gnuLongName = body.toString('utf8').replace(/\0+$/, '')
      continue
    }

    const rawName = paxNext?.path ?? gnuLongName ?? paxGlobal.path ?? (prefixPart ? `${prefixPart}/${namePart}` : namePart)
    paxNext = null
    gnuLongName = null

    if (typeFlag === '5') continue
    if (typeFlag === '1' || typeFlag === '2') {
      throw new Error(`tar contains unsupported link entry: ${rawName}`)
    }
    if (typeFlag !== '0' && typeFlag !== '\0') continue

    const rel = normalizeTarEntryPath(rawName)
    if (!rel) continue
    if (files.size >= MAX_ENTRIES) throw new Error('tar exceeds maximum entry count')
    totalBytes += body.length
    if (totalBytes > MAX_UNPACKED_BYTES) throw new Error('tar exceeds maximum unpacked size')
    files.set(rel, Buffer.from(body))
  }

  return files
}

export async function downloadAndStage({ name, version, tarballUrl, integrity, shasum, cacheRoot, timeoutMs = DOWNLOAD_TIMEOUT_MS, totalTimeoutMs = DOWNLOAD_TOTAL_TIMEOUT_MS }) {
  if (!tarballUrl || !/^https?:\/\//i.test(tarballUrl)) {
    throw new Error('invalid tarball URL')
  }
  const safeName = sanitizePackageKey(name)
  const pkgCacheRoot = join(cacheRoot, safeName)
  const stageDir = join(pkgCacheRoot, version)
  const markerPath = join(stageDir, '.upgrade-center-staged.json')

  const existingMarker = await readJson(markerPath)
  if (
    existingMarker &&
    existingMarker.name === name &&
    existingMarker.version === version &&
    existingMarker.integrity === (integrity ?? null) &&
    existingMarker.shasum === (shasum ?? null) &&
    existsSync(join(stageDir, 'package.json'))
  ) {
    const manifest = await readJson(join(stageDir, 'package.json'))
    if (manifest && manifest.name === name && manifest.version === version) {
      return { stageDir, files: existingMarker.files ?? [], cached: true }
    }
  }

  // Idle-based deadline: a big tarball (tens of MB) legitimately outlives any fixed window on a
  // slow link, while a stalled socket must still abort. Every chunk re-arms the idle timer; the
  // total budget only guards against a stream that never ends.
  const controller = new AbortController()
  let idleTimer = null
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => controller.abort(new Error(`tarball download stalled for ${timeoutMs} ms`)), timeoutMs)
  }
  const totalTimer = setTimeout(
    () => controller.abort(new Error(`tarball download exceeded ${totalTimeoutMs} ms`)),
    totalTimeoutMs,
  )
  let tgzBuffer
  armIdle()
  try {
    const response = await fetch(tarballUrl, { signal: controller.signal })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`tarball download HTTP ${response.status}`)
    }
    if (!response.body) {
      tgzBuffer = Buffer.from(await response.arrayBuffer())
    } else {
      const chunks = []
      for await (const chunk of response.body) {
        armIdle()
        chunks.push(Buffer.from(chunk))
      }
      tgzBuffer = Buffer.concat(chunks)
    }
  } catch (error) {
    if (controller.signal.aborted && controller.signal.reason instanceof Error) throw controller.signal.reason
    throw error
  } finally {
    if (idleTimer) clearTimeout(idleTimer)
    clearTimeout(totalTimer)
  }
  verifyIntegrity(tgzBuffer, integrity, shasum)

  const tarBuffer = gunzipSync(tgzBuffer)
  const entries = parseTar(tarBuffer)
  const pkgRaw = entries.get('package.json')
  if (!pkgRaw) throw new Error('tarball missing package.json')
  let manifest
  try { manifest = JSON.parse(pkgRaw.toString('utf8')) } catch (error) {
    throw new Error(`invalid tarball package.json: ${error.message}`)
  }
  if (manifest.name !== name) throw new Error(`tarball package name mismatch: expected ${name}, got ${manifest.name}`)
  if (manifest.version !== version) throw new Error(`tarball version mismatch: expected ${version}, got ${manifest.version}`)

  await mkdir(pkgCacheRoot, { recursive: true })
  const tempDir = join(pkgCacheRoot, `.staging-${version}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
  await mkdir(tempDir, { recursive: true })
  try {
    const fileList = []
    for (const [rel, data] of entries) {
      const dest = join(tempDir, ...rel.split('/'))
      await mkdir(dirname(dest), { recursive: true })
      await writeFile(dest, data)
      fileList.push(rel)
    }
    await writeFile(join(tempDir, '.upgrade-center-staged.json'), JSON.stringify({
      name,
      version,
      integrity: integrity ?? null,
      shasum: shasum ?? null,
      stagedAt: new Date().toISOString(),
      files: fileList,
    }, null, 2))
    await rm(stageDir, { recursive: true, force: true })
    await rename(tempDir, stageDir)
    return { stageDir, files: fileList, cached: false }
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}
