// The browser archive keeps everything personal as key -> value pairs: "prefs" and one "job:<id>"
// per posting the user has touched. IndexedDB holds them on the device; the in-memory version is
// for tests. Nothing here ever leaves the browser, except in a file the user exports.

export interface KV {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  /** Every pair whose key starts with `prefix`. */
  entries<T>(prefix: string): Promise<[string, T][]>
  /** Replaces the whole archive in one go (import): either all of it is written or nothing is. */
  replaceAll(pairs: [string, unknown][]): Promise<void>
}

export class MemoryKV implements KV {
  private data = new Map<string, unknown>()

  async get<T>(key: string) {
    return structuredClone(this.data.get(key)) as T | undefined
  }

  async set(key: string, value: unknown) {
    this.data.set(key, structuredClone(value))
  }

  async entries<T>(prefix: string) {
    return [...this.data].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)] as [string, T])
  }

  async replaceAll(pairs: [string, unknown][]) {
    this.data = new Map(pairs.map(([k, v]) => [k, structuredClone(v)]))
  }
}

const DB_NAME = 'jobhunt'
const STORE = 'kv'

/** IndexedDB with a single object store; every call is its own transaction. */
export class IndexedKV implements KV {
  private db: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('IndexedDB non disponibile'))
    })
    return this.db
  }

  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = work(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req ? req.result : (undefined as T))
      tx.onerror = () => reject(tx.error ?? new Error('Salvataggio non riuscito'))
      tx.onabort = () => reject(tx.error ?? new Error('Salvataggio annullato'))
    })
  }

  get<T>(key: string) {
    return this.run<T | undefined>('readonly', (s) => s.get(key))
  }

  async set(key: string, value: unknown) {
    await this.run('readwrite', (s) => s.put(value, key))
  }

  async entries<T>(prefix: string) {
    // keys from "job:" up to "job:￿" are exactly the ones starting with "job:"
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`)
    const db = await this.open()
    return new Promise<[string, T][]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const store = tx.objectStore(STORE)
      const keys = store.getAllKeys(range)
      const values = store.getAll(range)
      tx.oncomplete = () => resolve(keys.result.map((k, i) => [String(k), values.result[i] as T]))
      tx.onerror = () => reject(tx.error ?? new Error('Lettura non riuscita'))
    })
  }

  async replaceAll(pairs: [string, unknown][]) {
    await this.run('readwrite', (s) => {
      s.clear()
      for (const [k, v] of pairs) s.put(v, k)
    })
  }
}
