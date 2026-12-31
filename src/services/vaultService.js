/**
 * Vault Service — Transactional One-Time Legacy Migration & Blob Garbage Collection.
 *
 * Zero Pinia imports to preserve strict unidirectional layering:
 *   Pinia stores -> profileService / zipService -> vaultService -> fileStorageService / dbService.
 */

import * as dbService from './dbService.js'
import * as fileStorage from './fileStorageService.js'
import {
  ACTIVE_PROFILE_KEY,
  PROFILES_META_KEY,
  PROFILES_DATA_KEY,
  DOCUMENTS_STORAGE_KEY,
  VAULT_MIGRATED_KEY,
} from '../constants/storageKeys.js'
import { toCanonicalBlobId, isCanonicalBlobId } from '../utils/hash.js'
import {
  createEmptyProfilePayload,
  normalizeAllowedMimeType,
  normalizeVaultEntry,
  resolveUniqueFilename,
  sanitizeVaultLinksForProfile,
} from '../utils/vault.js'

/**
 * Collects all live referenced blob IDs across the active profile and inactive profiles.
 * Ignores stale entries in profilesData[activeId] and profiles absent from metaList.
 */
function collectLiveBlobIds(activeId, metaList, profilesData, activeDocs) {
  const liveIds = new Set()
  const addVaultList = (vaultFiles) => {
    if (!Array.isArray(vaultFiles)) return
    for (const entry of vaultFiles) {
      if (entry && typeof entry.id === 'string' && entry.id) {
        liveIds.add(entry.id)
      }
    }
  }

  addVaultList(activeDocs && activeDocs.vaultFiles)

  const safeProfilesData = profilesData && typeof profilesData === 'object' ? profilesData : {}
  if (Array.isArray(metaList)) {
    for (const meta of metaList) {
      if (!meta || !meta.id || meta.id === activeId) continue
      const payload = safeProfilesData[meta.id]
      if (payload && payload.documents) {
        addVaultList(payload.documents.vaultFiles)
      }
    }
  }

  return liveIds
}

/**
 * One-time, idempotent, sentinel-guarded migration that:
 * 1. Streams legacy non-canonical rows in IndexedDB `files` one key at a time (bounded RAM).
 * 2. Deletes 0-byte corrupted rows from `files` without creating vault entries.
 * 3. Hashes legacy blobs to canonical `sha256_<hex>` IDs, deduplicating identical bytes
 *    (keeping earliest `uploadedAt`, tie-breaking by lexicographic legacy ID, merging non-null links).
 * 4. Links canonical vault entries into active profile and every existing profile in `metaList`,
 *    preserving built-in checklist links and stripping invalid address/custom checklist links.
 * 5. Commits updated `bno_tracker_documents_v1`, `bno_profiles_data`, `bno_vault_migrated_v1 = true`,
 *    and deletes legacy non-canonical keys from `files` in ONE atomic `['app_state', 'files']` transaction.
 *
 * @returns {Promise<{ migrated: boolean, rekeyedCount: number, dedupedCount: number, profileCount: number }>}
 */
export async function migrateVaultToPerProfile() {
  if (!dbService.isIndexedDBAvailable()) {
    return { migrated: false, rekeyedCount: 0, dedupedCount: 0, profileCount: 0 }
  }

  const alreadyMigrated = await dbService.getItem(VAULT_MIGRATED_KEY)
  if (alreadyMigrated === true) {
    return { migrated: false, rekeyedCount: 0, dedupedCount: 0, profileCount: 0 }
  }

  // Stream legacy keys one at a time to avoid loading all ArrayBuffers into memory simultaneously
  const allKeys = await fileStorage.getAllBlobKeys()
  const legacyKeys = allKeys.filter((k) => !isCanonicalBlobId(k)).sort()

  const legacyKeysToDelete = []
  const canonicalMetaById = new Map()
  let rekeyedCount = 0
  let dedupedCount = 0

  for (const legacyKey of legacyKeys) {
    const row = await fileStorage.getFile(legacyKey)
    if (!row || !row.data) {
      // Remove corrupted empty legacy row without emitting a vault entry
      legacyKeysToDelete.push(legacyKey)
      continue
    }

    let rawBytes
    if (row.data instanceof ArrayBuffer) {
      rawBytes = row.data
    } else if (ArrayBuffer.isView(row.data)) {
      rawBytes = row.data.buffer.slice(
        row.data.byteOffset,
        row.data.byteOffset + row.data.byteLength,
      )
    } else if (typeof row.data.arrayBuffer === 'function') {
      rawBytes = await row.data.arrayBuffer()
    } else {
      rawBytes = new ArrayBuffer(0)
    }

    if (rawBytes.byteLength === 0) {
      legacyKeysToDelete.push(legacyKey)
      continue
    }

    const canonicalId = await toCanonicalBlobId(rawBytes)
    const mimeType = normalizeAllowedMimeType(row.mimeType, row.name || '')
    const uploadedAt =
      typeof row.uploadedAt === 'string' && row.uploadedAt
        ? row.uploadedAt
        : new Date().toISOString()

    await fileStorage.saveBlobIfAbsent({
      id: canonicalId,
      mimeType,
      size: rawBytes.byteLength,
      data: rawBytes,
      uploadedAt,
    })

    const candidate = normalizeVaultEntry({
      id: canonicalId,
      name: row.name,
      folderId: row.folderId,
      notes: row.notes,
      linkedYear: row.linkedYear,
      linkedItemId: row.linkedItemId,
      linkedAddressId: row.linkedAddressId,
      mimeType,
      size: rawBytes.byteLength,
      uploadedAt,
    })

    if (!canonicalMetaById.has(canonicalId)) {
      canonicalMetaById.set(canonicalId, candidate)
      rekeyedCount++
    } else {
      dedupedCount++
      const existing = canonicalMetaById.get(canonicalId)
      const isEarlier =
        candidate.uploadedAt && (!existing.uploadedAt || candidate.uploadedAt < existing.uploadedAt)
      if (isEarlier) {
        existing.uploadedAt = candidate.uploadedAt
      }
      // Merge non-null links if the primary entry lacked them
      if (!existing.linkedItemId && candidate.linkedItemId) {
        existing.linkedYear = candidate.linkedYear
        existing.linkedItemId = candidate.linkedItemId
      }
      if (!existing.linkedAddressId && !existing.linkedItemId && candidate.linkedAddressId) {
        existing.linkedAddressId = candidate.linkedAddressId
      }
      if (!existing.notes && candidate.notes) {
        existing.notes = candidate.notes
      }
    }

    legacyKeysToDelete.push(legacyKey)
  }

  const migratedEntries = Array.from(canonicalMetaById.values())

  // Helper that merges migratedEntries into an existing profile's documents object
  const buildMigratedDocuments = (existingDocs) => {
    const baseDocs = existingDocs && typeof existingDocs === 'object' ? { ...existingDocs } : {}
    const existingVault = Array.isArray(baseDocs.vaultFiles)
      ? baseDocs.vaultFiles.map(normalizeVaultEntry)
      : []
    const seenIds = new Set(existingVault.map((e) => e.id).filter(Boolean))

    const merged = [...existingVault]
    for (const template of migratedEntries) {
      if (seenIds.has(template.id)) continue
      const uniqueName = resolveUniqueFilename(template.name, merged)
      merged.push({ ...template, name: uniqueName })
      seenIds.add(template.id)
    }

    baseDocs.vaultFiles = sanitizeVaultLinksForProfile(merged, baseDocs)
    return baseDocs
  }

  const db = await dbService.getDB()
  if (!db) {
    return { migrated: false, rekeyedCount: 0, dedupedCount: 0, profileCount: 0 }
  }

  let profileCount = 0
  let didMigrate = true
  const tx = db.transaction([dbService.STORE_NAME, dbService.FILES_STORE], 'readwrite')
  const appStore = tx.objectStore(dbService.STORE_NAME)
  const filesStore = tx.objectStore(dbService.FILES_STORE)

  await dbService.awaitWriteTransaction(tx, {
    abortMessage: 'Vault migration transaction aborted',
    setup: (fail) => {
      dbService.readTxEntries(
        [
          { key: 'migrated', req: appStore.get(VAULT_MIGRATED_KEY) },
          { key: 'activeId', req: appStore.get(ACTIVE_PROFILE_KEY) },
          { key: 'metaList', req: appStore.get(PROFILES_META_KEY) },
          { key: 'profilesData', req: appStore.get(PROFILES_DATA_KEY) },
          { key: 'activeDocs', req: appStore.get(DOCUMENTS_STORAGE_KEY) },
        ],
        ({ migrated, activeId, metaList, profilesData, activeDocs }) => {
          // Re-check sentinel inside the transaction to prevent concurrent-tab double migration
          if (migrated === true) {
            didMigrate = false
            return
          }

          const safeActiveDocs = buildMigratedDocuments(activeDocs)
          appStore.put({ key: DOCUMENTS_STORAGE_KEY, value: safeActiveDocs })

          const safeProfilesData =
            profilesData && typeof profilesData === 'object' ? { ...profilesData } : {}
          const safeMetaList = Array.isArray(metaList) ? metaList : []
          profileCount = Math.max(1, safeMetaList.length)

          for (const meta of safeMetaList) {
            if (!meta || !meta.id || meta.id === activeId) continue
            const payload =
              safeProfilesData[meta.id] && typeof safeProfilesData[meta.id] === 'object'
                ? { ...safeProfilesData[meta.id] }
                : createEmptyProfilePayload()
            payload.documents = buildMigratedDocuments(payload.documents)
            safeProfilesData[meta.id] = payload
          }

          if (safeMetaList.length > 0 || Object.keys(safeProfilesData).length > 0) {
            appStore.put({ key: PROFILES_DATA_KEY, value: safeProfilesData })
          }

          appStore.put({ key: VAULT_MIGRATED_KEY, value: true })

          for (const legacyKey of legacyKeysToDelete) {
            if (!isCanonicalBlobId(legacyKey)) {
              filesStore.delete(legacyKey)
            }
          }
        },
        fail,
      )
    },
  })

  if (!didMigrate) {
    return { migrated: false, rekeyedCount: 0, dedupedCount: 0, profileCount: 0 }
  }
  return { migrated: true, rekeyedCount, dedupedCount, profileCount }
}

/**
 * Deletes unreferenced binary blobs from IndexedDB `files` inside ONE atomic
 * `['app_state', 'files']` readwrite transaction.
 *
 * - Pass an array of candidate blob IDs after targeted unlinks/deletes/replaces.
 * - Pass `null` (or omit) for a startup key-only orphan sweep (`getAllKeys() - liveIds`).
 *
 * @param {Array<string>|null} [candidateBlobIds=null]
 * @returns {Promise<{ deletedIds: Array<string>, retainedIds: Array<string> }>}
 */
export async function gcUnreferencedBlobs(candidateBlobIds = null) {
  if (!dbService.isIndexedDBAvailable()) {
    return { deletedIds: [], retainedIds: [] }
  }
  if (Array.isArray(candidateBlobIds) && candidateBlobIds.length === 0) {
    return { deletedIds: [], retainedIds: [] }
  }

  const db = await dbService.getDB()
  if (!db) {
    return { deletedIds: [], retainedIds: [] }
  }

  const deletedIds = []
  const retainedIds = []

  const tx = db.transaction([dbService.STORE_NAME, dbService.FILES_STORE], 'readwrite')
  const appStore = tx.objectStore(dbService.STORE_NAME)
  const filesStore = tx.objectStore(dbService.FILES_STORE)

  await dbService.awaitWriteTransaction(tx, {
    abortMessage: 'Blob GC transaction aborted',
    setup: (fail) => {
      dbService.readTxEntries(
        [
          { key: 'migrated', req: appStore.get(VAULT_MIGRATED_KEY) },
          { key: 'activeId', req: appStore.get(ACTIVE_PROFILE_KEY) },
          { key: 'metaList', req: appStore.get(PROFILES_META_KEY) },
          { key: 'profilesData', req: appStore.get(PROFILES_DATA_KEY) },
          { key: 'activeDocs', req: appStore.get(DOCUMENTS_STORAGE_KEY) },
          {
            key: 'storedKeys',
            req: filesStore.getAllKeys(),
            mapValue: (res) => (Array.isArray(res) ? res.map(String) : []),
          },
        ],
        ({ migrated, activeId, metaList, profilesData, activeDocs, storedKeys }) => {
          if (migrated !== true) {
            return
          }

          const liveIds = collectLiveBlobIds(activeId, metaList, profilesData, activeDocs)
          const storedKeySet = new Set(storedKeys)
          const targets =
            candidateBlobIds === null
              ? storedKeys
              : Array.from(
                  new Set(candidateBlobIds.filter((id) => Boolean(id) && storedKeySet.has(id))),
                )

          for (const id of targets) {
            if (!liveIds.has(id)) {
              filesStore.delete(id)
              deletedIds.push(id)
            } else {
              retainedIds.push(id)
            }
          }
        },
        fail,
      )
    },
  })

  return { deletedIds, retainedIds }
}
