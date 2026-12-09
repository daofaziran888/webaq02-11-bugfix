import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'survey-field-desk:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function fallbackRows(): Record<string, EntryRow[]> {
  return clone(SEED_ROWS)
}

function parseRows(raw: string): Record<string, EntryRow[]> | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallbackRows(), ...parsed }
  } catch {
    return null
  }
}

// 缓存之外记住最后一次从 localStorage 读到的原文：另一个页面撤回控制点后，
// 本页下一次读取会看到原文变化，立即换用新数据，而不是一直用打开页面时的旧快照。
let cache: Record<string, EntryRow[]> | null = null
let cacheRaw: string | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (typeof window === 'undefined' || !window.localStorage) {
    if (cache === null) cache = fallbackRows()
    return cache
  }

  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (cache !== null && raw === cacheRaw) {
    return cache
  }

  if (!raw) {
    cache = fallbackRows()
    cacheRaw = JSON.stringify(cache)
    window.localStorage.setItem(STORAGE_KEY, cacheRaw)
    return cache
  }

  const parsed = parseRows(raw)
  if (!parsed) {
    cache = fallbackRows()
    cacheRaw = JSON.stringify(cache)
    window.localStorage.setItem(STORAGE_KEY, cacheRaw)
    return cache
  }

  cache = parsed
  cacheRaw = raw
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  cacheRaw = JSON.stringify(next)
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, cacheRaw)
  }
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}
