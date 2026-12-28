// Semver parsing, comparison, bump classification, and Node/DSH engine range matching.

export function parseVersion(value) {
  const match = /^[v=]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value ?? '').trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  }
}

export function comparePrerelease(left, right) {
  if (left.length === 0 && right.length === 0) return 0
  if (left.length === 0) return 1
  if (right.length === 0) return -1
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index]
    const b = right[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) {
      const difference = Number(a) - Number(b)
      if (difference !== 0) return difference < 0 ? -1 : 1
    } else if (aNumeric) return -1
    else if (bNumeric) return 1
    else if (a !== b) return a < b ? -1 : 1
  }
  return 0
}

export function compareVersions(left, right) {
  const a = typeof left === 'string' ? parseVersion(left) : left
  const b = typeof right === 'string' ? parseVersion(right) : right
  if (!a || !b) return null
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] < b.core[index] ? -1 : 1
  }
  return comparePrerelease(a.pre, b.pre)
}

export function bumpKind(from, to) {
  const a = parseVersion(from)
  const b = parseVersion(to)
  if (!a || !b) return 'unknown'
  const order = compareVersions(a, b)
  if (order === null || order >= 0) return null
  if (b.major !== a.major) return 'major'
  if (b.minor !== a.minor) return 'minor'
  if (b.patch !== a.patch) return 'patch'
  return 'prerelease'
}

function parsePartial(token) {
  const cleaned = token.trim().replace(/^[v=]+/, '')
  const [mainPart, prePart] = cleaned.split('-', 2)
  const parts = mainPart.split('.')
  const toNum = (part) => (part === undefined || part === '' || part === '*' || part === 'x' || part === 'X' ? null : /^\d+$/.test(part) ? Number(part) : NaN)
  const major = toNum(parts[0])
  const minor = toNum(parts[1])
  const patch = toNum(parts[2])
  if (Number.isNaN(major) || Number.isNaN(minor) || Number.isNaN(patch)) return null
  return { major, minor, patch, pre: prePart ? prePart.split('.') : [] }
}

function matchesComparator(version, token) {
  const trimmed = token.trim()
  if (!trimmed || trimmed === '*' || trimmed === 'x' || trimmed === 'X') return true

  const match = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(trimmed)
  if (!match) return false
  const op = match[1] || '='
  const rawTarget = match[2].trim()
  if (rawTarget === '*' || rawTarget === 'x' || rawTarget === 'X') return true

  const p = parsePartial(rawTarget)
  if (!p) return false
  const maj = p.major ?? 0
  const min = p.minor ?? 0
  const pat = p.patch ?? 0
  const lower = { core: [maj, min, pat], pre: p.pre }

  if (op === '^') {
    if (compareVersions(version, lower) < 0) return false
    let upperCore
    if (p.major === null) return true
    if (p.major > 0) upperCore = [p.major + 1, 0, 0]
    else if (p.minor !== null && p.minor > 0) upperCore = [0, p.minor + 1, 0]
    else if (p.patch !== null) upperCore = [0, 0, p.patch + 1]
    else upperCore = [0, 1, 0]
    if (version.pre.length > 0 && version.core.join('.') !== lower.core.join('.')) return false
    return compareVersions(version, { core: upperCore, pre: ['0'] }) < 0
  }

  if (op === '~') {
    if (compareVersions(version, lower) < 0) return false
    if (p.major === null) return true
    const upperCore = p.minor === null ? [p.major + 1, 0, 0] : [p.major, p.minor + 1, 0]
    if (version.pre.length > 0 && version.core.join('.') !== lower.core.join('.')) return false
    return compareVersions(version, { core: upperCore, pre: ['0'] }) < 0
  }

  if (op === '=' && (p.minor === null || p.patch === null)) {
    if (p.major === null) return true
    if (version.major !== p.major) return false
    if (p.minor !== null && version.minor !== p.minor) return false
    return version.pre.length === 0
  }

  const cmp = compareVersions(version, lower)
  if (op === '=') return cmp === 0
  if (op === '>') return cmp > 0
  if (op === '>=') return cmp >= 0
  if (op === '<') return cmp < 0
  if (op === '<=') return cmp <= 0
  return false
}

function comparatorTuple(token) {
  const match = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(token.trim())
  if (!match) return null
  const p = parsePartial(match[2].trim())
  if (!p) return null
  return {
    core: [p.major ?? 0, p.minor ?? 0, p.patch ?? 0],
    pre: p.pre,
  }
}

function matchesComparatorSet(version, tokens) {
  if (tokens.length === 0) return false
  if (!tokens.every((token) => matchesComparator(version, token))) return false
  if (version.pre.length === 0) return true
  const comparators = tokens.map(comparatorTuple).filter(Boolean)
  // A range that declares a prerelease boundary opts into prereleases inside it;
  // a range without one keeps npm's rule that no prerelease matches at all.
  return comparators.some((comp) => comp.pre.length > 0)
}

export function satisfiesRange(versionText, rangeText) {
  const range = String(rangeText ?? '').trim()
  const version = parseVersion(versionText)
  // npm semver matches every release with '*' (and with the empty range) but no prerelease.
  // An unparsable version keeps the historical answer for these two ranges.
  if (range === '' || range === '*') return !version || version.pre.length === 0
  if (!version) return false
  const clauses = String(rangeText).split('||')
  for (const clause of clauses) {
    const trimmed = clause.trim()
    if (!trimmed) continue
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed)
    if (hyphen) {
      if (matchesComparatorSet(version, ['>=' + hyphen[1], '<=' + hyphen[2]])) return true
      continue
    }
    const tokens = trimmed.replace(/([<>]=?|=|\^|~)\s+/g, '$1').split(/\s+/).filter(Boolean)
    if (matchesComparatorSet(version, tokens)) return true
  }
  return false
}
