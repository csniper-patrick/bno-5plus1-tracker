export const DB_NAME = 'bno_5plus1_tracker_db'
export const DB_VERSION = 2
export const STORE_NAME = 'app_state'
export const FILES_STORE = 'files'

let dbPromise = null
const memoryFallback = new Map()

/**
 * Checks whether an error represents an IndexedDB / browser storage quota failure.
 * Covers standard QuotaExceededError (code 22) and Firefox NS_ERROR_DOM_QUOTA_REACHED (code 1014).
 *
 * @param {any} err
 * @returns {boolean}
 */
export function isQuotaExceededError(err) {
  if (!err) return false
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  )
}

/**
 * Checks if IndexedDB is available in the current environment.
 *
 * @returns {boolean} True if IndexedDB is supported.
 */
export function isIndexedDBAvailable() {
  return typeof window !== 'undefined' && 'indexedDB' in window && window.indexedDB !== null
}

/**
 * Opens and returns the IndexedDB database instance wrapped in a Promise.
 *
 * @returns {Promise<IDBDatabase|null>}
 */
export function getDB() {
  if (!isIndexedDBAvailable()) {
    return Promise.resolve(null)
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = (event) => {
        const db = event.target.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' })
        }
        // v2: Add files object store for binary document blob storage
        if (!db.objectStoreNames.contains(FILES_STORE)) {
          const filesStore = db.createObjectStore(FILES_STORE, { keyPath: 'id' })
          filesStore.createIndex('folderId', 'folderId', { unique: false })
        }
      }
      request.onblocked = () => {
        console.warn('IndexedDB open blocked by another connection.')
      }
      request.onsuccess = (event) => {
        const db = event.target.result
        db.onversionchange = () => {
          try {
            db.close()
          } catch {
            // ignore close error
          }
          dbPromise = null
        }
        resolve(db)
      }
      request.onerror = (event) => {
        console.error('IndexedDB open error:', event.target.error)
        dbPromise = null
        reject(event.target.error)
      }
    })
  }
  return dbPromise
}

/**
 * Gets a value from IndexedDB by key.
 *
 * @param {string} key
 * @returns {Promise<any>} The stored value or null.
 */
export async function getItem(key) {
  if (!isIndexedDBAvailable()) {
    return memoryFallback.has(key) ? memoryFallback.get(key) : null
  }
  try {
    const db = await getDB()
    if (!db) return memoryFallback.has(key) ? memoryFallback.get(key) : null
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const req = store.get(key)
      req.onsuccess = () => {
        resolve(req.result ? req.result.value : null)
      }
      req.onerror = () => reject(req.error)
    })
  } catch (e) {
    console.error(`dbService.getItem error for key "${key}":`, e)
    return memoryFallback.has(key) ? memoryFallback.get(key) : null
  }
}

function cloneForIDB(value) {
  if (value !== undefined && value !== null && typeof value === 'object') {
    try {
      return JSON.parse(JSON.stringify(value))
    } catch {
      return value
    }
  }
  return value
}

/**
 * Reads multiple IndexedDB requests inside an active transaction using direct
 * `req.onsuccess` / `req.onerror` callbacks and a pending counter (no Promise hops,
 * preventing TransactionInactiveError in WebKit/Safari).
 *
 * @param {Array<{ key: string, req: IDBRequest, mapValue?: Function }>} entries
 * @param {Function} onComplete - Called synchronously with `{ [key]: value }` in the final onsuccess tick.
 * @param {Function} onError - Called on any request error or callback throw.
 */
export function readTxEntries(entries, onComplete, onError) {
  const results = {}
  let pending = entries.length
  let failed = false

  if (pending === 0) {
    try {
      onComplete(results)
    } catch (err) {
      onError(err)
    }
    return
  }

  for (const entry of entries) {
    const { key, req, mapValue } = entry
    req.onsuccess = () => {
      if (failed) return
      try {
        results[key] =
          typeof mapValue === 'function'
            ? mapValue(req.result)
            : req.result
              ? req.result.value
              : null
      } catch (err) {
        failed = true
        onError(err)
        return
      }
      pending--
      if (pending === 0) {
        try {
          onComplete(results)
        } catch (err) {
          failed = true
          onError(err)
        }
      }
    }
    req.onerror = () => {
      if (failed) return
      failed = true
      onError(req.error)
    }
  }
}

/**
 * Awaits completion of an IndexedDB readwrite transaction, settling once on
 * request error, transaction abort/error, or transaction completion.
 *
 * When `setup` is provided, it runs synchronously inside the Promise executor so
 * IndexedDB transactions never auto-commit before the first request is queued.
 * If `setup` throws or rejects (or `req.onerror` fires), `tx.abort()` is invoked
 * so earlier queued writes cannot commit partially.
 *
 * @param {IDBTransaction} tx
 * @param {Object} [options={}]
 * @param {IDBRequest|null} [options.req=null]
 * @param {Function|null} [options.setup=null] - Synchronous callback `(fail) => void | Promise`.
 * @param {Function|null} [options.onComplete=null] - Optional value factory on tx.oncomplete.
 * @param {Function|null} [options.normalizeError=null] - Optional error mapper before reject.
 * @param {string} [options.abortMessage='IndexedDB transaction aborted']
 * @returns {Promise<any>}
 */
export function awaitWriteTransaction(tx, options = {}) {
  const {
    req = null,
    setup = null,
    onComplete = null,
    normalizeError = null,
    abortMessage = 'IndexedDB transaction aborted',
  } = options

  return new Promise((resolve, reject) => {
    let settled = false
    const fail = (err, abortTx = false) => {
      if (abortTx) {
        try {
          if (tx && typeof tx.abort === 'function') {
            tx.abort()
          }
        } catch {
          // Transaction may already be aborted or inactive
        }
      }
      if (!settled) {
        settled = true
        let finalErr = err
        if (typeof normalizeError === 'function') {
          try {
            finalErr = normalizeError(err)
          } catch (normErr) {
            finalErr = normErr
          }
        }
        reject(finalErr)
      }
    }

    if (req) {
      req.onerror = () => fail(req.error, true)
    }
    tx.onabort = () => fail(tx.error || (req && req.error) || new Error(abortMessage), false)
    tx.onerror = () => fail(tx.error || (req && req.error), false)
    tx.oncomplete = () => {
      if (!settled) {
        settled = true
        resolve(typeof onComplete === 'function' ? onComplete() : undefined)
      }
    }

    if (typeof setup === 'function') {
      try {
        const result = setup((err) => fail(err, true))
        if (result && typeof result.then === 'function') {
          result.catch((err) => fail(err, true))
        }
      } catch (err) {
        fail(err, true)
      }
    }
  })
}

/**
 * Executes an atomic read-modify-write transaction on `app_state`.
 * Reads `keysToRead` inside a single `readwrite` transaction using direct callbacks
 * (Safari/WebKit safe), calls `updater(values)` synchronously, and persists any
 * returned `writes` map in the same transaction.
 *
 * `updater` should return `{ writes?: Object, result?: any }`.
 *
 * @param {Array<string>} keysToRead
 * @param {Function} updater
 * @returns {Promise<any>}
 */
export async function runAppStateTransaction(keysToRead, updater) {
  const safeKeys = Array.isArray(keysToRead) ? keysToRead : []

  if (!isIndexedDBAvailable()) {
    const values = {}
    for (const key of safeKeys) {
      values[key] = memoryFallback.has(key) ? memoryFallback.get(key) : null
    }
    const { writes, result } = updater(values) || {}
    if (writes && typeof writes === 'object') {
      for (const [k, v] of Object.entries(writes)) {
        memoryFallback.set(k, v)
      }
    }
    return result
  }

  const db = await getDB()
  if (!db) {
    const values = {}
    for (const key of safeKeys) {
      values[key] = memoryFallback.has(key) ? memoryFallback.get(key) : null
    }
    const { writes, result } = updater(values) || {}
    if (writes && typeof writes === 'object') {
      for (const [k, v] of Object.entries(writes)) {
        memoryFallback.set(k, v)
      }
    }
    return result
  }

  const tx = db.transaction(STORE_NAME, 'readwrite')
  const store = tx.objectStore(STORE_NAME)
  let returnValue

  return await awaitWriteTransaction(tx, {
    abortMessage: 'IndexedDB app_state transaction aborted',
    onComplete: () => returnValue,
    setup: (fail) => {
      const entries = safeKeys.map((key) => ({ key, req: store.get(key) }))
      readTxEntries(
        entries,
        (values) => {
          const outcome = updater(values) || {}
          returnValue = outcome.result
          if (outcome.writes && typeof outcome.writes === 'object') {
            for (const [k, v] of Object.entries(outcome.writes)) {
              store.put({ key: k, value: cloneForIDB(v) })
            }
          }
        },
        fail,
      )
    },
  })
}

/**
 * Sets a value in IndexedDB by key.
 * Rethrows write errors (quota and non-quota) when IndexedDB is available instead of
 * silently masking them in memoryFallback.
 *
 * @param {string} key
 * @param {any} value
 * @returns {Promise<void>}
 */
export async function setItem(key, value) {
  if (!isIndexedDBAvailable()) {
    memoryFallback.set(key, value)
    return
  }
  const db = await getDB()
  if (!db) {
    memoryFallback.set(key, value)
    return
  }
  const tx = db.transaction(STORE_NAME, 'readwrite')
  const store = tx.objectStore(STORE_NAME)
  const req = store.put({ key, value: cloneForIDB(value) })
  return await awaitWriteTransaction(tx, { req })
}

/**
 * Removes an item from IndexedDB by key.
 *
 * @param {string} key
 * @returns {Promise<void>}
 */
export async function removeItem(key) {
  if (!isIndexedDBAvailable()) {
    memoryFallback.delete(key)
    return
  }
  const db = await getDB()
  if (!db) {
    memoryFallback.delete(key)
    return
  }
  const tx = db.transaction(STORE_NAME, 'readwrite')
  const store = tx.objectStore(STORE_NAME)
  const req = store.delete(key)
  return await awaitWriteTransaction(tx, { req })
}

/**
 * Gets multiple items from IndexedDB by array of keys.
 *
 * @param {Array<string>} keys
 * @returns {Promise<Object>} Object mapping key -> stored value.
 */
export async function getItems(keys) {
  const result = {}
  if (!isIndexedDBAvailable()) {
    for (const key of keys) {
      result[key] = memoryFallback.has(key) ? memoryFallback.get(key) : null
    }
    return result
  }
  try {
    const db = await getDB()
    if (!db) {
      for (const key of keys) {
        result[key] = memoryFallback.has(key) ? memoryFallback.get(key) : null
      }
      return result
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      let pending = keys.length
      if (pending === 0) return resolve(result)

      keys.forEach((key) => {
        const req = store.get(key)
        req.onsuccess = () => {
          result[key] = req.result ? req.result.value : null
          pending--
          if (pending === 0) resolve(result)
        }
        req.onerror = () => reject(req.error)
      })
    })
  } catch (e) {
    console.error('dbService.getItems error:', e)
    for (const key of keys) {
      result[key] = memoryFallback.has(key) ? memoryFallback.get(key) : null
    }
    return result
  }
}

/**
 * Sets multiple items in IndexedDB in a single transaction.
 * Rethrows write errors (quota and non-quota) when IndexedDB is available instead of
 * silently masking them in memoryFallback.
 *
 * @param {Object} itemsMap - Object with key-value pairs to store.
 * @returns {Promise<void>}
 */
export async function setItems(itemsMap) {
  if (!itemsMap || typeof itemsMap !== 'object') return
  const keys = Object.keys(itemsMap)
  if (keys.length === 0) return

  if (!isIndexedDBAvailable()) {
    for (const key of keys) {
      memoryFallback.set(key, itemsMap[key])
    }
    return
  }
  const db = await getDB()
  if (!db) {
    for (const key of keys) {
      memoryFallback.set(key, itemsMap[key])
    }
    return
  }
  const tx = db.transaction(STORE_NAME, 'readwrite')
  const store = tx.objectStore(STORE_NAME)
  keys.forEach((key) => {
    store.put({ key, value: cloneForIDB(itemsMap[key]) })
  })
  return await awaitWriteTransaction(tx)
}

/**
 * Clears all data from IndexedDB `app_state` and `files` object stores and memory fallback.
 *
 * @returns {Promise<void>}
 */
export async function clear() {
  memoryFallback.clear()
  if (!isIndexedDBAvailable()) return
  const db = await getDB()
  if (!db) return
  const storesToClear = [STORE_NAME]
  if (db.objectStoreNames && db.objectStoreNames.contains(FILES_STORE)) {
    storesToClear.push(FILES_STORE)
  }
  const tx = db.transaction(storesToClear, 'readwrite')
  for (const name of storesToClear) {
    tx.objectStore(name).clear()
  }
  return await awaitWriteTransaction(tx)
}

/**
 * Automatically migrates specified keys from localStorage to IndexedDB if present.
 * Clears migrated keys from localStorage upon completion.
 *
 * @param {Array<string>} keys - Array of localStorage key names.
 * @returns {Promise<void>}
 */
export async function migrateFromLocalStorage(keys) {
  if (typeof globalThis.localStorage === 'undefined') return
  for (const key of keys) {
    try {
      const lsVal = globalThis.localStorage.getItem(key)
      if (lsVal !== null) {
        const existingIdbVal = await getItem(key)
        if (existingIdbVal === null) {
          let valToSave = lsVal
          try {
            valToSave = JSON.parse(lsVal)
          } catch {
            valToSave = lsVal
          }
          await setItem(key, valToSave)
        }
        globalThis.localStorage.removeItem(key)
      }
    } catch (e) {
      console.error(`Migration error for key "${key}":`, e)
    }
  }
}

/**
 * Resets internal database connection cache (useful for test suites).
 */
export function resetDBCache() {
  dbPromise = null
  memoryFallback.clear()
}
