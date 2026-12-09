/** 测试环境的最小 localStorage / window 替身。 */
export class MemoryStorage {
  private map = new Map<string, string>()

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value))
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }

  clear(): void {
    this.map.clear()
  }
}

export function installBrowserShim(): MemoryStorage {
  const storage = new MemoryStorage()
  const target = globalThis as unknown as { window?: unknown; localStorage?: unknown }
  target.window = { localStorage: storage }
  target.localStorage = storage
  return storage
}
