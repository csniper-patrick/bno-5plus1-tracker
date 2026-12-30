/**
 * Profile Service — Multi-Profile Data Management & IndexedDB Swapping Service.
 *
 * Manages active profile selection, profile metadata list, and atomic swapping of
 * profile-specific data in IndexedDB ('app_state' store).
 */

import * as dbService from './dbService.js'
import * as vaultService from './vaultService.js'
import {
  ACTIVE_PROFILE_KEY,
  PROFILES_META_KEY,
  PROFILES_DATA_KEY,
  DOCUMENTS_STORAGE_KEY,
} from '../constants/storageKeys.js'
import {
  createEmptyDocumentsPayload,
  createEmptyProfilePayload,
  normalizeVaultEntry,
  resolveUniqueFilename,
} from '../utils/vault.js'
import { generateId } from '../utils/id.js'

export { ACTIVE_PROFILE_KEY, PROFILES_META_KEY, PROFILES_DATA_KEY }

/** Serializes profile read-modify-write mutations to prevent overlapping PROFILES_DATA_KEY races */
let profileMutationQueue = Promise.resolve()

function serializeProfileMutation(fn) {
  const run = profileMutationQueue.then(fn, fn)
  profileMutationQueue = run.catch(() => {})
  return run
}

function readSnapshotFromValues(values) {
  return {
    absences: values['bno_absences'] || [],
    visaStartDate: values['bno_visa_start_date'] || '',
    visaExpiryDate: values['bno_visa_expire_date'] || '',
    ukArrivalDate: values['bno_uk_arrival_date'] || '',
    ilrApprovedDate: values['bno_ilr_approved_date'] || '',
    documents: values[DOCUMENTS_STORAGE_KEY] || null,
  }
}

export const DEFAULT_PROFILE_ID = 'profile_default'
export const DEFAULT_PROFILE_NAME = 'Main Applicant'
export const DEFAULT_PROFILE_COLOR = '#1976D2'

/** Active data keys that get swapped in and out of app_state per profile */
export const ACTIVE_DATA_KEYS = [
  'bno_absences',
  'bno_visa_start_date',
  'bno_visa_expire_date',
  'bno_uk_arrival_date',
  'bno_ilr_approved_date',
  DOCUMENTS_STORAGE_KEY,
]

function buildActiveItemsMap(payload) {
  const safePayload = payload || {}
  const docs =
    safePayload.documents && typeof safePayload.documents === 'object'
      ? {
          ...safePayload.documents,
          vaultFiles: Array.isArray(safePayload.documents.vaultFiles)
            ? safePayload.documents.vaultFiles.map(normalizeVaultEntry)
            : [],
        }
      : createEmptyDocumentsPayload()
  return {
    bno_absences: Array.isArray(safePayload.absences) ? safePayload.absences : [],
    bno_visa_start_date: safePayload.visaStartDate || '',
    bno_visa_expire_date: safePayload.visaExpiryDate || '',
    bno_uk_arrival_date: safePayload.ukArrivalDate || '',
    bno_ilr_approved_date: safePayload.ilrApprovedDate || '',
    [DOCUMENTS_STORAGE_KEY]: docs,
  }
}

/**
 * Color options for profile avatars
 */
export const PROFILE_COLOR_OPTIONS = [
  '#1976D2', // Blue
  '#E91E63', // Pink / Magenta
  '#2E7D32', // Green
  '#9C27B0', // Purple
  '#ED6C02', // Orange
  '#00838F', // Cyan / Teal
  '#673AB7', // Deep Purple
  '#D32F2F', // Red
]

/**
 * Snapshots current active keys into a profile payload object.
 *
 * @returns {Promise<Object>} Profile payload containing all active tracker data.
 */
export async function snapshotActivePayload() {
  const activeItems = await dbService.getItems(ACTIVE_DATA_KEYS)
  return {
    absences: activeItems['bno_absences'] || [],
    visaStartDate: activeItems['bno_visa_start_date'] || '',
    visaExpiryDate: activeItems['bno_visa_expire_date'] || '',
    ukArrivalDate: activeItems['bno_uk_arrival_date'] || '',
    ilrApprovedDate: activeItems['bno_ilr_approved_date'] || '',
    documents: activeItems[DOCUMENTS_STORAGE_KEY] || null,
  }
}

/**
 * Restores a profile payload object into active IndexedDB keys.
 *
 * @param {Object} payload - Profile payload containing absences, visa dates, documents.
 * @returns {Promise<void>}
 */
export async function restoreActivePayload(payload) {
  await dbService.setItems(buildActiveItemsMap(payload))
}

/**
 * One-time application bootstrap:
 * 1. Migrates legacy localStorage document key before vault migration.
 * 2. Initializes default profile metadata if missing.
 * 3. Runs atomic, sentinel-guarded legacy vault migration & SHA-256 re-keying.
 * 4. Runs a single key-only orphan blob sweep before interactive uploads start.
 *
 * @returns {Promise<{ activeId: string, metaList: Array }>} Current profile configuration.
 */
export async function bootstrapProfilesAndVault() {
  await dbService.migrateFromLocalStorage([DOCUMENTS_STORAGE_KEY])
  await initProfiles()
  let migrationError = null
  try {
    await vaultService.migrateVaultToPerProfile()
  } catch (err) {
    migrationError = err
    console.error('Vault migration failed during startup:', err)
  }
  try {
    await vaultService.gcUnreferencedBlobs(null)
  } catch (gcErr) {
    console.warn('Startup orphan blob sweep skipped:', gcErr)
  }
  const profileState = await initProfiles()
  return { ...profileState, migrationError }
}

/**
 * Initializes profile metadata and structure if running for the first time.
 * Migrates single-profile data seamlessly into the default "Main Applicant" profile.
 *
 * @returns {Promise<{ activeId: string, metaList: Array }>} Current profile configuration.
 */
export async function initProfiles() {
  let activeId = await dbService.getItem(ACTIVE_PROFILE_KEY)
  let metaList = (await dbService.getItem(PROFILES_META_KEY)) || []
  let profilesData = (await dbService.getItem(PROFILES_DATA_KEY)) || {}

  // Migrate existing single profile data into default profile if meta is empty
  if (!Array.isArray(metaList) || metaList.length === 0) {
    activeId = DEFAULT_PROFILE_ID
    const defaultMeta = {
      id: DEFAULT_PROFILE_ID,
      name: DEFAULT_PROFILE_NAME,
      avatarColor: DEFAULT_PROFILE_COLOR,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    metaList = [defaultMeta]

    // Save initial profile metadata and active profile ID atomically
    await dbService.setItems({
      [ACTIVE_PROFILE_KEY]: activeId,
      [PROFILES_META_KEY]: metaList,
      [PROFILES_DATA_KEY]: profilesData,
    })
  } else if (!activeId || !metaList.some((m) => m.id === activeId)) {
    activeId = metaList[0].id
    await dbService.setItem(ACTIVE_PROFILE_KEY, activeId)
  }

  return { activeId, metaList: metaList.map((m) => ({ ...m })) }
}

/**
 * Atomically switches current active profile to target profile ID.
 *
 * @param {string} targetProfileId - The ID of the profile to switch to.
 * @returns {Promise<boolean>} True if switch succeeded.
 */
export async function switchProfile(targetProfileId) {
  return serializeProfileMutation(() =>
    dbService.runAppStateTransaction(
      [ACTIVE_PROFILE_KEY, PROFILES_META_KEY, PROFILES_DATA_KEY, ...ACTIVE_DATA_KEYS],
      (values) => {
        const currentActiveId = values[ACTIVE_PROFILE_KEY] || DEFAULT_PROFILE_ID
        if (currentActiveId === targetProfileId) {
          return { result: true }
        }

        const metaList = Array.isArray(values[PROFILES_META_KEY]) ? values[PROFILES_META_KEY] : []
        const targetMeta = metaList.find((m) => m.id === targetProfileId)
        if (!targetMeta) {
          console.error(`switchProfile error: Target profile "${targetProfileId}" does not exist.`)
          return { result: false }
        }

        const profilesData =
          values[PROFILES_DATA_KEY] && typeof values[PROFILES_DATA_KEY] === 'object'
            ? { ...values[PROFILES_DATA_KEY] }
            : {}

        profilesData[currentActiveId] = readSnapshotFromValues(values)
        const targetPayload = profilesData[targetProfileId] || createEmptyProfilePayload()
        delete profilesData[targetProfileId]

        return {
          writes: {
            ...buildActiveItemsMap(targetPayload),
            [ACTIVE_PROFILE_KEY]: targetProfileId,
            [PROFILES_DATA_KEY]: profilesData,
          },
          result: true,
        }
      },
    ),
  )
}

/**
 * Creates a new profile and automatically switches to it.
 *
 * @param {string} name - Display name of the new profile.
 * @param {string} [avatarColor] - Color hex code for avatar badge.
 * @returns {Promise<Object>} Newly created profile metadata object.
 */
export async function createProfile(name, avatarColor) {
  return serializeProfileMutation(() =>
    dbService.runAppStateTransaction(
      [ACTIVE_PROFILE_KEY, PROFILES_META_KEY, PROFILES_DATA_KEY, ...ACTIVE_DATA_KEYS],
      (values) => {
        const metaList = Array.isArray(values[PROFILES_META_KEY])
          ? [...values[PROFILES_META_KEY]]
          : []
        const chosenColor =
          avatarColor || PROFILE_COLOR_OPTIONS[metaList.length % PROFILE_COLOR_OPTIONS.length]
        const newId = `profile_${Date.now()}_${generateId(4)}`

        const newMeta = {
          id: newId,
          name: name.trim() || `Profile ${metaList.length + 1}`,
          avatarColor: chosenColor,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }

        const currentActiveId = values[ACTIVE_PROFILE_KEY] || DEFAULT_PROFILE_ID
        const profilesData =
          values[PROFILES_DATA_KEY] && typeof values[PROFILES_DATA_KEY] === 'object'
            ? { ...values[PROFILES_DATA_KEY] }
            : {}
        profilesData[currentActiveId] = readSnapshotFromValues(values)
        metaList.push(newMeta)

        return {
          writes: {
            ...buildActiveItemsMap(createEmptyProfilePayload()),
            [PROFILES_META_KEY]: metaList,
            [PROFILES_DATA_KEY]: profilesData,
            [ACTIVE_PROFILE_KEY]: newId,
          },
          result: newMeta,
        }
      },
    ),
  )
}

/**
 * Updates profile metadata (name or color).
 *
 * @param {string} profileId - Target profile ID.
 * @param {Object} updates - Metadata properties to update ({ name, avatarColor }).
 * @returns {Promise<Array>} Updated metaList.
 */
export async function updateProfileMeta(profileId, updates) {
  return serializeProfileMutation(() =>
    dbService.runAppStateTransaction([PROFILES_META_KEY], (values) => {
      const metaList = Array.isArray(values[PROFILES_META_KEY])
        ? values[PROFILES_META_KEY].map((m) => ({ ...m }))
        : []
      const profile = metaList.find((m) => m.id === profileId)
      if (!profile) {
        return { result: metaList.map((m) => ({ ...m })) }
      }

      if (typeof updates.name === 'string' && updates.name.trim()) {
        profile.name = updates.name.trim()
      }
      if (typeof updates.avatarColor === 'string' && updates.avatarColor.trim()) {
        profile.avatarColor = updates.avatarColor.trim()
      }
      profile.updatedAt = new Date().toISOString()

      return {
        writes: { [PROFILES_META_KEY]: metaList },
        result: metaList.map((m) => ({ ...m })),
      }
    }),
  )
}

/**
 * Deletes a profile. If deleting current active profile, switches to another profile first.
 * Safety check: Prevents deleting if only 1 profile remains.
 *
 * @param {string} profileId - ID of profile to delete.
 * @returns {Promise<{ success: boolean, newActiveId: string|null }>} Result status.
 */
export async function deleteProfile(profileId) {
  const txOutcome = await serializeProfileMutation(() =>
    dbService.runAppStateTransaction(
      [ACTIVE_PROFILE_KEY, PROFILES_META_KEY, PROFILES_DATA_KEY, DOCUMENTS_STORAGE_KEY],
      (values) => {
        let metaList = Array.isArray(values[PROFILES_META_KEY])
          ? [...values[PROFILES_META_KEY]]
          : []
        if (metaList.length <= 1) {
          return { result: { success: false, newActiveId: null, removedBlobIds: [] } }
        }

        const currentActiveId = values[ACTIVE_PROFILE_KEY] || DEFAULT_PROFILE_ID
        const profilesData =
          values[PROFILES_DATA_KEY] && typeof values[PROFILES_DATA_KEY] === 'object'
            ? { ...values[PROFILES_DATA_KEY] }
            : {}
        let newActiveId = currentActiveId

        let removedBlobIds = []
        if (currentActiveId === profileId) {
          const activeDocs = values[DOCUMENTS_STORAGE_KEY]
          if (activeDocs && Array.isArray(activeDocs.vaultFiles)) {
            removedBlobIds = activeDocs.vaultFiles.map((f) => f && f.id).filter(Boolean)
          }
        } else if (profilesData[profileId] && profilesData[profileId].documents) {
          const targetVault = profilesData[profileId].documents.vaultFiles
          if (Array.isArray(targetVault)) {
            removedBlobIds = targetVault.map((f) => f && f.id).filter(Boolean)
          }
        }

        const writes = {}
        if (currentActiveId === profileId) {
          const remaining = metaList.find((m) => m.id !== profileId)
          if (remaining) {
            const targetPayload = profilesData[remaining.id] || createEmptyProfilePayload()
            Object.assign(writes, buildActiveItemsMap(targetPayload))
            delete profilesData[remaining.id]
            newActiveId = remaining.id
            writes[ACTIVE_PROFILE_KEY] = newActiveId
          }
        }

        metaList = metaList.filter((m) => m.id !== profileId)
        delete profilesData[profileId]
        writes[PROFILES_META_KEY] = metaList
        writes[PROFILES_DATA_KEY] = profilesData

        return {
          writes,
          result: { success: true, newActiveId, removedBlobIds },
        }
      },
    ),
  )

  if (txOutcome.success && txOutcome.removedBlobIds.length > 0) {
    await vaultService.gcUnreferencedBlobs(txOutcome.removedBlobIds)
  }

  return { success: txOutcome.success, newActiveId: txOutcome.newActiveId }
}

/**
 * Duplicates a profile's data and metadata into a new profile atomically in one transaction.
 *
 * @param {string} profileId - ID of profile to duplicate.
 * @returns {Promise<Object|null>} Metadata of newly created duplicate profile.
 */
export async function duplicateProfile(profileId) {
  return serializeProfileMutation(() =>
    dbService.runAppStateTransaction(
      [ACTIVE_PROFILE_KEY, PROFILES_META_KEY, PROFILES_DATA_KEY, ...ACTIVE_DATA_KEYS],
      (values) => {
        const metaList = Array.isArray(values[PROFILES_META_KEY])
          ? [...values[PROFILES_META_KEY]]
          : []
        const sourceMeta = metaList.find((m) => m.id === profileId)
        if (!sourceMeta) {
          return { result: null }
        }

        const currentActiveId = values[ACTIVE_PROFILE_KEY] || DEFAULT_PROFILE_ID
        const profilesData =
          values[PROFILES_DATA_KEY] && typeof values[PROFILES_DATA_KEY] === 'object'
            ? { ...values[PROFILES_DATA_KEY] }
            : {}

        const currentSnapshot = readSnapshotFromValues(values)
        const sourcePayload =
          currentActiveId === profileId ? currentSnapshot : profilesData[profileId] || null
        const clonedPayload = sourcePayload
          ? JSON.parse(JSON.stringify(sourcePayload))
          : createEmptyProfilePayload()

        const newId = `profile_${Date.now()}_${generateId(4)}`
        const newMeta = {
          id: newId,
          name: `${sourceMeta.name} (Copy)`,
          avatarColor:
            sourceMeta.avatarColor ||
            PROFILE_COLOR_OPTIONS[metaList.length % PROFILE_COLOR_OPTIONS.length],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }

        profilesData[currentActiveId] = currentSnapshot
        metaList.push(newMeta)

        return {
          writes: {
            ...buildActiveItemsMap(clonedPayload),
            [PROFILES_META_KEY]: metaList,
            [PROFILES_DATA_KEY]: profilesData,
            [ACTIVE_PROFILE_KEY]: newId,
          },
          result: newMeta,
        }
      },
    ),
  )
}

/**
 * One-way document sharing: adds a metadata reference to `fileEntry.id` into each selected
 * target profile that does not already hold it. Never removes entries from other profiles.
 *
 * Copies initial `name`, `folderId`, `notes`, `mimeType`, and `size` with a fresh `uploadedAt`,
 * omits checklist/address links, and auto-suffixes conflicting filenames case-insensitively.
 *
 * @param {Object} fileEntry - Source vault file metadata entry from the active profile.
 * @param {string|Array<string>} targetProfileIds - Target profile ID or array of IDs.
 * @returns {Promise<{ success: boolean, addedCount: number, skippedExistingCount: number, renamedTargets: Array<{ profileId: string, name: string }> }>}
 */
export async function shareDocumentToProfiles(fileEntry, targetProfileIds) {
  if (!fileEntry || !fileEntry.id) {
    return { success: false, addedCount: 0, skippedExistingCount: 0, renamedTargets: [] }
  }

  return serializeProfileMutation(() =>
    dbService.runAppStateTransaction(
      [ACTIVE_PROFILE_KEY, PROFILES_META_KEY, PROFILES_DATA_KEY],
      (values) => {
        const currentActiveId = values[ACTIVE_PROFILE_KEY] || DEFAULT_PROFILE_ID
        const metaList = Array.isArray(values[PROFILES_META_KEY]) ? values[PROFILES_META_KEY] : []
        const profilesData =
          values[PROFILES_DATA_KEY] && typeof values[PROFILES_DATA_KEY] === 'object'
            ? { ...values[PROFILES_DATA_KEY] }
            : {}

        const ids = Array.isArray(targetProfileIds)
          ? targetProfileIds
          : targetProfileIds
            ? [targetProfileIds]
            : []
        const validIds = Array.from(
          new Set(ids.filter((id) => id !== currentActiveId && metaList.some((m) => m.id === id))),
        )

        let addedCount = 0
        let skippedExistingCount = 0
        const renamedTargets = []
        const nowIso = new Date().toISOString()

        for (const profileId of validIds) {
          const payload =
            profilesData[profileId] && typeof profilesData[profileId] === 'object'
              ? { ...profilesData[profileId] }
              : createEmptyProfilePayload()
          const docs =
            payload.documents && typeof payload.documents === 'object'
              ? { ...payload.documents }
              : createEmptyDocumentsPayload()
          const vaultFiles = Array.isArray(docs.vaultFiles) ? [...docs.vaultFiles] : []

          if (vaultFiles.some((f) => f && f.id === fileEntry.id)) {
            skippedExistingCount++
            continue
          }

          const desiredName = fileEntry.name || 'unnamed'
          const resolvedName = resolveUniqueFilename(desiredName, vaultFiles)
          if (resolvedName !== desiredName) {
            renamedTargets.push({ profileId, name: resolvedName })
          }

          vaultFiles.push(
            normalizeVaultEntry({
              id: fileEntry.id,
              name: resolvedName,
              folderId: fileEntry.folderId || 'other',
              notes: fileEntry.notes || '',
              linkedYear: null,
              linkedItemId: null,
              linkedAddressId: null,
              mimeType: fileEntry.mimeType,
              size: fileEntry.size || 0,
              uploadedAt: nowIso,
            }),
          )

          docs.vaultFiles = vaultFiles
          payload.documents = docs
          profilesData[profileId] = payload
          addedCount++
        }

        return {
          writes: addedCount > 0 ? { [PROFILES_DATA_KEY]: profilesData } : undefined,
          result: { success: true, addedCount, skippedExistingCount, renamedTargets },
        }
      },
    ),
  )
}

/**
 * Copies an absence record to one or more target profiles, preserving its ID and data integrity.
 *
 * @param {Object} record - Absence record to copy.
/**
 * Sets the exact list of other profiles that should share an absence record.
 * Adds/updates the record in selected profiles, and removes the record from any unselected profiles.
 *
 * @param {Object} record - Absence record to share.
 * @param {string|Array<string>} targetProfileIds - Single target profile ID or array of profile IDs.
 * @returns {Promise<{ success: boolean, count: number }>}
 */
export async function syncSharedAbsenceProfiles(record, targetProfileIds) {
  if (!record || !record.id) {
    return { success: false, count: 0 }
  }

  return serializeProfileMutation(() =>
    dbService.runAppStateTransaction(
      [ACTIVE_PROFILE_KEY, PROFILES_META_KEY, PROFILES_DATA_KEY],
      (values) => {
        const currentActiveId = values[ACTIVE_PROFILE_KEY] || DEFAULT_PROFILE_ID
        const metaList = Array.isArray(values[PROFILES_META_KEY]) ? values[PROFILES_META_KEY] : []
        const profilesData =
          values[PROFILES_DATA_KEY] && typeof values[PROFILES_DATA_KEY] === 'object'
            ? { ...values[PROFILES_DATA_KEY] }
            : {}

        const ids = Array.isArray(targetProfileIds)
          ? targetProfileIds
          : targetProfileIds
            ? [targetProfileIds]
            : []
        const validIds = ids.filter(
          (id) => id !== currentActiveId && metaList.some((m) => m.id === id),
        )
        const selectedSet = new Set(validIds)

        const clonedRecord = {
          id: record.id,
          startDate: record.startDate,
          endDate: record.endDate,
          dest: record.dest || '',
          reason: record.reason || '',
          stops:
            Array.isArray(record.stops) && record.stops.length >= 2
              ? record.stops.map((s) => ({ date: s.date || '', dest: s.dest || '' }))
              : [
                  { date: record.startDate, dest: record.dest || '' },
                  { date: record.endDate, dest: '' },
                ],
          createdAt: record.createdAt || new Date().toISOString(),
        }

        let syncedCount = 0
        for (const profile of metaList) {
          if (profile.id === currentActiveId) continue

          const profileId = profile.id
          const targetPayload = profilesData[profileId]
            ? { ...profilesData[profileId] }
            : createEmptyProfilePayload()
          targetPayload.absences = Array.isArray(targetPayload.absences)
            ? [...targetPayload.absences]
            : []

          const vStart = targetPayload.visaStartDate || ''
          const uArrival = targetPayload.ukArrivalDate || ''
          const isEligible =
            Boolean(vStart) &&
            (!record.startDate || record.startDate >= vStart) &&
            (!uArrival || !record.startDate || record.startDate >= uArrival)

          if (selectedSet.has(profileId) && isEligible) {
            const existingIdx = targetPayload.absences.findIndex((a) => a.id === clonedRecord.id)
            if (existingIdx !== -1) {
              targetPayload.absences[existingIdx] = {
                ...targetPayload.absences[existingIdx],
                ...clonedRecord,
              }
            } else {
              targetPayload.absences.push({ ...clonedRecord })
            }

            targetPayload.absences.sort((a, b) => {
              const startDiff = (a.startDate || '').localeCompare(b.startDate || '')
              if (startDiff !== 0) return startDiff
              return (a.endDate || '').localeCompare(b.endDate || '')
            })
            syncedCount++
          } else {
            targetPayload.absences = targetPayload.absences.filter((a) => a.id !== record.id)
          }

          profilesData[profileId] = targetPayload
        }

        return {
          writes: { [PROFILES_DATA_KEY]: profilesData },
          result: { success: true, count: syncedCount },
        }
      },
    ),
  )
}

/**
 * Copies or syncs an absence record to target profiles.
 *
 * @param {Object} record - Absence record to copy.
 * @param {string|Array<string>} targetProfileIds - Single target profile ID or array of profile IDs.
 * @returns {Promise<{ success: boolean, count: number }>}
 */
export async function copyAbsenceToProfiles(record, targetProfileIds) {
  return syncSharedAbsenceProfiles(record, targetProfileIds)
}

/**
 * Copies an absence record to a single target profile.
 *
 * @param {Object} record - Absence record to copy.
 * @param {string} targetProfileId - Target profile ID.
 * @returns {Promise<{ success: boolean, count: number }>}
 */
export async function copyAbsenceToProfile(record, targetProfileId) {
  return syncSharedAbsenceProfiles(record, [targetProfileId])
}

/**
 * Synchronizes an updated absence record across all other profiles where the record exists by ID.
 * Checks all profile payloads in IndexedDB and updates the matching record accordingly to maintain consistency.
 *
 * @param {Object} updatedRecord - Absence record object containing updated fields and id.
 * @returns {Promise<{ success: boolean, updatedCount: number, updatedProfiles: Array<string> }>}
 */
export async function syncUpdatedAbsenceAcrossProfiles(updatedRecord) {
  if (!updatedRecord || !updatedRecord.id) {
    return { success: false, updatedCount: 0, updatedProfiles: [] }
  }

  return serializeProfileMutation(() =>
    dbService.runAppStateTransaction(
      [ACTIVE_PROFILE_KEY, PROFILES_META_KEY, PROFILES_DATA_KEY],
      (values) => {
        const currentActiveId = values[ACTIVE_PROFILE_KEY] || DEFAULT_PROFILE_ID
        const metaList = Array.isArray(values[PROFILES_META_KEY]) ? values[PROFILES_META_KEY] : []
        const profilesData =
          values[PROFILES_DATA_KEY] && typeof values[PROFILES_DATA_KEY] === 'object'
            ? { ...values[PROFILES_DATA_KEY] }
            : {}

        let updatedCount = 0
        const updatedProfiles = []

        const clonedUpdate = {
          id: updatedRecord.id,
          startDate: updatedRecord.startDate,
          endDate: updatedRecord.endDate,
          dest: updatedRecord.dest || '',
          ...(updatedRecord.reason !== undefined ? { reason: updatedRecord.reason } : {}),
          stops:
            Array.isArray(updatedRecord.stops) && updatedRecord.stops.length >= 2
              ? updatedRecord.stops.map((s) => ({ date: s.date || '', dest: s.dest || '' }))
              : [
                  { date: updatedRecord.startDate, dest: updatedRecord.dest || '' },
                  { date: updatedRecord.endDate, dest: '' },
                ],
        }

        for (const profileId of Object.keys(profilesData)) {
          if (profileId === currentActiveId) continue

          const payload = profilesData[profileId]
          if (payload && Array.isArray(payload.absences)) {
            const idx = payload.absences.findIndex((a) => a.id === updatedRecord.id)
            if (idx !== -1) {
              const nextPayload = { ...payload, absences: [...payload.absences] }
              const oldAbsence = nextPayload.absences[idx]
              nextPayload.absences[idx] = {
                ...oldAbsence,
                ...clonedUpdate,
                createdAt:
                  oldAbsence.createdAt || updatedRecord.createdAt || new Date().toISOString(),
              }

              nextPayload.absences.sort((a, b) => {
                const startDiff = (a.startDate || '').localeCompare(b.startDate || '')
                if (startDiff !== 0) return startDiff
                return (a.endDate || '').localeCompare(b.endDate || '')
              })

              profilesData[profileId] = nextPayload
              updatedCount++
              const profileMeta = metaList.find((m) => m.id === profileId)
              updatedProfiles.push(profileMeta ? profileMeta.name : profileId)
            }
          }
        }

        return {
          writes: updatedCount > 0 ? { [PROFILES_DATA_KEY]: profilesData } : undefined,
          result: { success: true, updatedCount, updatedProfiles },
        }
      },
    ),
  )
}

/**
 * Retrieves the entire profiles data payload dictionary from IndexedDB.
 *
 * @returns {Promise<Object>} Object mapping profile IDs to their data payloads.
 */
export async function getProfilesData() {
  return (await dbService.getItem(PROFILES_DATA_KEY)) || {}
}

/**
 * Finds all other profiles that contain a given absence record ID in their saved data.
 *
 * @param {string} absenceId - The ID of the absence record to check.
 * @returns {Promise<Array<Object>>} List of profile metadata objects sharing the absence.
 */
export async function getProfilesSharingAbsence(absenceId) {
  if (!absenceId) return []
  const currentActiveId = (await dbService.getItem(ACTIVE_PROFILE_KEY)) || DEFAULT_PROFILE_ID
  const metaList = (await dbService.getItem(PROFILES_META_KEY)) || []
  const profilesData = (await dbService.getItem(PROFILES_DATA_KEY)) || {}

  const matchingProfiles = []
  for (const profile of metaList) {
    if (profile.id === currentActiveId) continue
    const data = profilesData[profile.id]
    if (data && Array.isArray(data.absences)) {
      if (data.absences.some((a) => a.id === absenceId)) {
        matchingProfiles.push({ ...profile })
      }
    }
  }
  return matchingProfiles
}
