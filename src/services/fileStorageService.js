/**
 * File Storage Service — IndexedDB-backed immutable binary blob storage.
 *
 * Shares the unified IndexedDB connection from dbService.js (DB_VERSION = 2).
 * Mutable per-profile metadata (name, folderId, notes, checklist/address links) lives in
 * each profile's `bno_tracker_documents_v1.vaultFiles` array.
 *
 * Blob record schema ('files' object store, keyPath: 'id'):
 * {
 *   id: string,           // Canonical SHA-256 blob ID ('sha256_<64-hex>')
 *   mimeType: string,     // Normalized allowed MIME type (or 'application/octet-stream')
 *   size: number,         // File size in bytes
 *   data: ArrayBuffer,    // Raw file bytes
 *   uploadedAt: string,   // ISO timestamp when blob was first stored
 * }
 */

import {
  getDB,
  FILES_STORE,
  isIndexedDBAvailable,
  resetDBCache,
  isQuotaExceededError,
  awaitWriteTransaction,
} from './dbService.js'
import { ALLOWED_MIME_TYPES, VAULT_ERROR_CODES } from '../constants/documents.js'

export { ALLOWED_MIME_TYPES }

/** Maximum file size: 10 MB */
export const MAX_FILE_SIZE = 10 * 1024 * 1024

/** Human-readable allowed extensions */
export const ALLOWED_EXTENSIONS = '.pdf, .jpg, .jpeg, .png, .webp, .heic, .heif, .txt'

function markQuotaError(err) {
  if (isQuotaExceededError(err)) {
    const quotaErr = new Error((err && err.message) || 'Device storage quota exceeded.', {
      cause: err,
    })
    quotaErr.name = (err && err.name) || 'QuotaExceededError'
    quotaErr.code = VAULT_ERROR_CODES.QUOTA_EXCEEDED
    return quotaErr
  }
  return err
}

function assertBlobWithinSizeLimit(blobRecord) {
  const data = blobRecord && blobRecord.data
  const byteLength =
    data && typeof data.byteLength === 'number'
      ? data.byteLength
      : data && typeof data.size === 'number'
        ? data.size
        : 0
  const declaredSize = blobRecord && typeof blobRecord.size === 'number' ? blobRecord.size : 0
  if (byteLength > MAX_FILE_SIZE || declaredSize > MAX_FILE_SIZE) {
    const err = new Error(`File exceeds maximum size of ${formatFileSize(MAX_FILE_SIZE)}`)
    err.code = VAULT_ERROR_CODES.FILE_TOO_LARGE
    throw err
  }
}

/**
 * Saves a blob record (including binary data) to IndexedDB.
 * Enforces MAX_FILE_SIZE and propagates QuotaExceededError / NS_ERROR_DOM_QUOTA_REACHED.
 *
 * @param {Object} blobRecord - Blob record with id and data properties.
 * @returns {Promise<void>}
 */
export async function saveFile(blobRecord) {
  assertBlobWithinSizeLimit(blobRecord)
  const db = await getDB()
  if (!db) return

  const tx = db.transaction(FILES_STORE, 'readwrite')
  const store = tx.objectStore(FILES_STORE)
  const req = store.put(blobRecord)
  await awaitWriteTransaction(tx, { req, normalizeError: markQuotaError })
}

/**
 * Saves a blob record only if its key does not already exist in the `files` store.
 * Avoids rewriting multi-megabyte identical blobs during deduplicated uploads/imports.
 *
 * @param {Object} blobRecord - Immutable blob record with canonical id and data.
 * @returns {Promise<{ written: boolean }>}
 */
export async function saveBlobIfAbsent(blobRecord) {
  assertBlobWithinSizeLimit(blobRecord)
  const db = await getDB()
  if (!db) return { written: false }

  const tx = db.transaction(FILES_STORE, 'readwrite')
  const store = tx.objectStore(FILES_STORE)
  let written = false

  return awaitWriteTransaction(tx, {
    normalizeError: markQuotaError,
    onComplete: () => ({ written }),
    setup: (fail) => {
      const keyReq = store.getKey(blobRecord.id)
      keyReq.onsuccess = () => {
        if (keyReq.result === undefined) {
          const putReq = store.put(blobRecord)
          putReq.onerror = () => fail(putReq.error)
          written = true
        }
      }
      keyReq.onerror = () => fail(keyReq.error)
    },
  })
}

/**
 * Checks whether a blob key exists in the `files` store without reading its binary bytes.
 *
 * @param {string} id - Blob ID.
 * @returns {Promise<boolean>}
 */
export async function hasBlob(id) {
  if (!id) return false
  const db = await getDB()
  if (!db) return false

  return new Promise((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readonly')
    const store = tx.objectStore(FILES_STORE)
    const req = store.getKey(id)
    req.onsuccess = () => resolve(req.result !== undefined)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Returns all stored primary keys from the `files` store without reading binary blobs.
 *
 * @returns {Promise<Array<string>>}
 */
export async function getAllBlobKeys() {
  const db = await getDB()
  if (!db) return []

  return new Promise((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readonly')
    const store = tx.objectStore(FILES_STORE)
    const req = store.getAllKeys()
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result.map(String) : [])
    req.onerror = () => reject(req.error)
  })
}

/**
 * Retrieves a blob record (including binary data) by ID.
 *
 * @param {string} id - Blob ID.
 * @returns {Promise<Object|null>} Blob record or null.
 */
export async function getFile(id) {
  if (!id) return null
  const db = await getDB()
  if (!db) return null

  return new Promise((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readonly')
    const store = tx.objectStore(FILES_STORE)
    const req = store.get(id)
    req.onsuccess = () => resolve(req.result || null)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Retrieves all full blob records (including binary data). Used primarily by tests.
 *
 * @returns {Promise<Array<Object>>}
 */
export async function getAllFilesWithData() {
  const db = await getDB()
  if (!db) return []

  return new Promise((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readonly')
    const store = tx.objectStore(FILES_STORE)
    const req = store.getAll()
    req.onsuccess = () => resolve(req.result || [])
    req.onerror = () => reject(req.error)
  })
}

/**
 * Deletes a blob record by ID.
 *
 * @param {string} id - Blob ID to delete.
 * @returns {Promise<void>}
 */
export async function deleteFile(id) {
  if (!id) return
  const db = await getDB()
  if (!db) return

  const tx = db.transaction(FILES_STORE, 'readwrite')
  const store = tx.objectStore(FILES_STORE)
  const req = store.delete(id)
  await awaitWriteTransaction(tx, { req })
}

/**
 * Clears all blob records from the `files` store (for test suites).
 *
 * @returns {Promise<void>}
 */
export async function clearFiles() {
  if (!isIndexedDBAvailable()) return
  const db = await getDB()
  if (!db) return

  const tx = db.transaction(FILES_STORE, 'readwrite')
  const store = tx.objectStore(FILES_STORE)
  const req = store.clear()
  await awaitWriteTransaction(tx, { req })
}

/**
 * Reads a browser File object into an ArrayBuffer.
 *
 * @param {File} file - Browser File object.
 * @returns {Promise<ArrayBuffer>}
 */
export function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      if (file && typeof file.arrayBuffer === 'function') {
        return resolve(file.arrayBuffer())
      }
      return resolve(new ArrayBuffer((file && file.size) || 0))
    }
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(file)
  })
}

/**
 * Creates an Object URL from a file record's data for preview/download.
 *
 * @param {Object} fileRecord - File record with data and mimeType.
 * @returns {string} Object URL (caller must revoke when done).
 */
export function createFileURL(fileRecord) {
  const blob = new Blob([fileRecord.data], { type: fileRecord.mimeType })
  return URL.createObjectURL(blob)
}

/**
 * Formats bytes into human-readable size string.
 *
 * @param {number} bytes - File size in bytes.
 * @returns {string} Formatted size (e.g. '2.4 MB').
 */
export function formatFileSize(bytes) {
  if (!bytes || typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1))
  const size = (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0)
  return `${size} ${units[i]}`
}

/**
 * Resets the shared DB connection cache (delegates to dbService.resetDBCache).
 */
export function resetFileDBCache() {
  resetDBCache()
}
