// Shared safe JSON file reading for the upgrade center modules.
// A missing, unreadable, or malformed file yields null instead of throwing.
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

export async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return null }
}

export function readJsonSync(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}
