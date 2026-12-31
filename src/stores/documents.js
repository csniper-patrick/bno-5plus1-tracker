import { defineStore } from 'pinia'
import { ref, computed, watch, nextTick } from 'vue'
import { normalizeDate } from '../utils/date.js'
import { generateId } from '../utils/id.js'
import { formatNin } from '../utils/format.js'
import * as dbService from '../services/dbService.js'
import * as fileStorage from '../services/fileStorageService.js'
import * as vaultService from '../services/vaultService.js'
import { toCanonicalBlobId } from '../utils/hash.js'
import {
  isSafeFileName,
  normalizeAllowedMimeType,
  normalizeVaultEntry,
  sanitizeFolderId,
  sanitizeVaultLinksForProfile,
} from '../utils/vault.js'
import { DOCUMENTS_STORAGE_KEY as STORAGE_KEY } from '../constants/storageKeys.js'
import {
  DEFAULT_FOLDERS,
  STANDARD_DEFAULT_ITEMS,
  VAULT_ERROR_CODES,
} from '../constants/documents.js'
import { useAbsentsStore } from './absents.js'
import {
  applyEnglishTestPatch,
  getDefaultEnglishTest,
  getRequiredEnglishLevelInfo,
  isEnglishLevelMismatch as checkEnglishLevelMismatch,
  isEnglishRequirementMet,
  normalizeEnglishTestRecord,
  syncEnglishTestToRequiredLevel,
} from '../constants/english.js'

export { DEFAULT_FOLDERS, STANDARD_DEFAULT_ITEMS }

function createVaultError(code, message, extra = {}) {
  const err = new Error(message)
  err.code = code
  Object.assign(err, extra)
  return err
}

function createDuplicateFilenameError(existingName) {
  return createVaultError(
    VAULT_ERROR_CODES.DUPLICATE_FILENAME,
    `A file named "${existingName}" already exists. File names must be unique.`,
    { existingName },
  )
}

function rethrowIfQuotaError(err) {
  if (dbService.isQuotaExceededError(err)) {
    throw createVaultError(VAULT_ERROR_CODES.QUOTA_EXCEEDED, 'Device storage quota exceeded.')
  }
  throw err
}

function cloneState(val) {
  return JSON.parse(JSON.stringify(val))
}

function createDefaultLifeInUk() {
  return {
    status: 'not_started', // 'not_started' | 'scheduled' | 'passed'
    testDate: '',
    urn: '',
    testCenter: '',
    notes: '',
  }
}

function createDefaultNationalInsurance() {
  return {
    number: '',
    status: 'not_applied', // 'not_applied' | 'applied' | 'received'
    notes: '',
  }
}

/**
 * Generates default 5-year continuous residence proof checklist.
 *
 * @returns {Object<number, Array<{id: string, title: string, category: string, importance: string, status: string, notes: string, dateCollected: string}>>}
 */
function getDefaultResidenceChecklist() {
  const checklist = {}
  for (let year = 1; year <= 5; year++) {
    checklist[year] = STANDARD_DEFAULT_ITEMS.map((item) => ({
      id: `year_${year}_${item.idSuffix}`,
      title: item.title,
      category: item.category,
      importance: item.importance,
      status: 'pending',
      notes: '',
      dateCollected: '',
    }))
  }
  return checklist
}

/**
 * Sanitizes and normalizes residence checklist data from storage or backup imports.
 * Ensures the standard 4 default items exist for each year, preserves custom or modified user items,
 * and prunes untouched obsolete default items.
 *
 * @param {Object} loadedChecklist - Raw residence checklist object keyed by year (1 to 5).
 * @param {Array} [uploadedFilesList=[]] - Metadata list of uploaded files to check attached items.
 * @returns {Object} Sanitized residence checklist object.
 */
export function sanitizeResidenceChecklist(loadedChecklist, uploadedFilesList = []) {
  if (!loadedChecklist || typeof loadedChecklist !== 'object') {
    return getDefaultResidenceChecklist()
  }

  const linkedItemKeys = new Set()
  if (Array.isArray(uploadedFilesList)) {
    uploadedFilesList.forEach((f) => {
      if (f.linkedYear && f.linkedItemId) {
        linkedItemKeys.add(`${f.linkedYear}_${f.linkedItemId}`)
      }
    })
  }

  const result = {}

  for (let year = 1; year <= 5; year++) {
    const rawItems = Array.isArray(loadedChecklist[year]) ? loadedChecklist[year] : []
    const yearItems = []
    const matchedStandardSuffixes = new Set()

    rawItems.forEach((item) => {
      if (!item || typeof item !== 'object') return

      const stdMatch = STANDARD_DEFAULT_ITEMS.find(
        (std) =>
          item.id === `year_${year}_${std.idSuffix}` ||
          item.id === std.idSuffix ||
          (typeof item.id === 'string' && item.id.endsWith(`_${std.idSuffix}`)),
      )

      if (stdMatch) {
        matchedStandardSuffixes.add(stdMatch.idSuffix)
        yearItems.push({
          ...item,
          id: `year_${year}_${stdMatch.idSuffix}`,
          title: stdMatch.title,
          category: stdMatch.category,
          importance: stdMatch.importance,
          status: item.status || 'pending',
          notes: item.notes || '',
          dateCollected: normalizeDate(item.dateCollected || item.date_collected || ''),
        })
      } else {
        const hasFiles = linkedItemKeys.has(`${year}_${item.id}`)
        const isModified =
          !!item.isCustom ||
          (item.status && item.status !== 'pending') ||
          (item.notes && String(item.notes).trim() !== '') ||
          (item.dateCollected && String(item.dateCollected).trim() !== '') ||
          hasFiles

        if (isModified) {
          yearItems.push({
            ...item,
            id: item.id || generateId('custom'),
            title: item.title || 'Custom Evidence',
            category: item.category || 'Custom Evidence',
            status: item.status || 'pending',
            notes: item.notes || '',
            dateCollected: normalizeDate(item.dateCollected || item.date_collected || ''),
            isCustom: true,
          })
        }
      }
    })

    // Ensure all 4 standard default items exist for this year
    STANDARD_DEFAULT_ITEMS.forEach((std) => {
      if (!matchedStandardSuffixes.has(std.idSuffix)) {
        yearItems.push({
          id: `year_${year}_${std.idSuffix}`,
          title: std.title,
          category: std.category,
          importance: std.importance,
          status: 'pending',
          notes: '',
          dateCollected: '',
        })
      }
    })

    result[year] = yearItems
  }

  return result
}

/**
 * Sorts address records in descending order by move-in date (newest first).
 *
 * @param {Array<Object>} arr - List of address objects containing startDate.
 * @returns {Array<Object>} Sorted address array.
 */
function sortAddresses(arr) {
  if (!Array.isArray(arr)) return []
  return arr.sort((a, b) => {
    const startA = (a && a.startDate) || ''
    const startB = (b && b.startDate) || ''
    return startB < startA ? -1 : startB > startA ? 1 : 0
  })
}

/**
 * Pinia store for Document & Qualification Tracking.
 * Manages reactive state and persistence for Life in the UK test, English B1/B2 requirement,
 * 5-Year continuous residence supporting evidence, and UK Address History.
 */
export const useDocumentsStore = defineStore('documents', () => {
  const absentsStore = useAbsentsStore()
  const isInitialized = ref(false)
  const lastPersistenceError = ref(null)
  // Blocks all saves, uploads, and English-level sync during profile load/switch.
  let isHydrating = false
  let storeGeneration = 0
  // Suppresses only reactive background writes during a synchronous mutation + watcher flush.
  let watcherSuppressCount = 0

  function mutateWithoutWatcher(fn) {
    watcherSuppressCount++
    try {
      fn()
    } finally {
      nextTick().finally(() => {
        watcherSuppressCount = Math.max(0, watcherSuppressCount - 1)
      })
    }
  }

  async function runWithSuppressedWatchers(mutateFn, rollbackFn) {
    watcherSuppressCount++
    try {
      mutateFn()
      await nextTick()
    } finally {
      watcherSuppressCount = Math.max(0, watcherSuppressCount - 1)
    }

    try {
      return await saveToStorage()
    } catch (err) {
      if (rollbackFn) {
        watcherSuppressCount++
        try {
          rollbackFn()
          await nextTick()
        } finally {
          watcherSuppressCount = Math.max(0, watcherSuppressCount - 1)
        }
      }
      throw err
    }
  }

  function getGeneration() {
    return storeGeneration
  }

  function captureSnapshot() {
    return {
      lifeInUk: cloneState(lifeInUk.value),
      englishTest: cloneState(englishTest.value),
      nationalInsurance: cloneState(nationalInsurance.value),
      residenceChecklist: cloneState(residenceChecklist.value),
      addressHistory: cloneState(addressHistory.value),
      uploadedFiles: cloneState(uploadedFiles.value),
    }
  }

  function applySnapshot(snapshot) {
    if (!snapshot) return
    lifeInUk.value = snapshot.lifeInUk
    englishTest.value = snapshot.englishTest
    nationalInsurance.value = snapshot.nationalInsurance
    residenceChecklist.value = snapshot.residenceChecklist
    addressHistory.value = snapshot.addressHistory
    uploadedFiles.value = snapshot.uploadedFiles
  }

  async function restoreSnapshot(snapshot) {
    if (!snapshot) return
    await runWithSuppressedWatchers(() => {
      applySnapshot(snapshot)
    })
  }

  /** Computed English CEFR level requirement derived from ILR dates */
  const englishRequirementInfo = computed(() => {
    const period = absentsStore.ilrQualifyingPeriod || {}
    return getRequiredEnglishLevelInfo({
      ilrApprovedDate: absentsStore.ilrApprovedDate || '',
      earliestApplicationDate: period.earliestApplicationDate || '',
      targetDate: period.targetDate || '',
    })
  })

  const requiredEnglishLevel = computed(() => englishRequirementInfo.value.requiredLevel)

  /** Life in the UK Test State */
  const lifeInUk = ref(createDefaultLifeInUk())

  /** English Language Qualification State */
  const englishTest = ref(getDefaultEnglishTest(requiredEnglishLevel.value))

  /** National Insurance (NIN/NINO) Record State */
  const nationalInsurance = ref(createDefaultNationalInsurance())

  /** 5-Year Continuous Residence Evidence Checklist State */
  const residenceChecklist = ref(getDefaultResidenceChecklist())

  /** UK Address History Log State */
  const addressHistory = ref([])

  /** Uploaded file metadata (loaded from IndexedDB, blobs loaded on-demand) */
  const uploadedFiles = ref([])

  /** Available folders for file organization */
  const folders = ref([...DEFAULT_FOLDERS])

  /** Prepares the store for profile reload by blocking watcher writes until initStore finishes. */
  function prepareReload() {
    storeGeneration++
    isHydrating = true
    isInitialized.value = false
  }

  /** Loads state from IndexedDB (zero reads from the binary `files` store). */
  async function initStore() {
    storeGeneration++
    isHydrating = true
    try {
      await dbService.migrateFromLocalStorage([STORAGE_KEY])
      const savedData = await dbService.getItem(STORAGE_KEY)

      // Unconditionally reset all sections to defaults before applying savedData fields
      // to prevent partial-object state bleed across profile switches.
      lifeInUk.value = createDefaultLifeInUk()
      englishTest.value = getDefaultEnglishTest(requiredEnglishLevel.value)
      nationalInsurance.value = createDefaultNationalInsurance()
      residenceChecklist.value = getDefaultResidenceChecklist()
      addressHistory.value = []
      uploadedFiles.value = []

      if (savedData && typeof savedData === 'object') {
        if (savedData.lifeInUk && typeof savedData.lifeInUk === 'object') {
          lifeInUk.value = savedData.lifeInUk
        }
        if (savedData.englishTest && typeof savedData.englishTest === 'object') {
          const normalized = normalizeEnglishTestRecord(
            savedData.englishTest,
            requiredEnglishLevel.value,
          )
          englishTest.value = absentsStore.isInitialized
            ? syncEnglishTestToRequiredLevel(normalized, requiredEnglishLevel.value)
            : normalized
        }
        if (savedData.nationalInsurance && typeof savedData.nationalInsurance === 'object') {
          const nin = { ...savedData.nationalInsurance }
          nin.number = formatNin(nin.number)
          if (
            nin.number.trim().length > 0 &&
            (!nin.status || nin.status === 'not_applied' || nin.status === 'applied')
          ) {
            nin.status = 'received'
          }
          nationalInsurance.value = nin
        }
        if (Array.isArray(savedData.vaultFiles)) {
          uploadedFiles.value = savedData.vaultFiles.map(normalizeVaultEntry)
        }
        if (savedData.residenceChecklist && typeof savedData.residenceChecklist === 'object') {
          residenceChecklist.value = sanitizeResidenceChecklist(
            savedData.residenceChecklist,
            uploadedFiles.value,
          )
        }
        if (Array.isArray(savedData.addressHistory)) {
          const sorted = [...savedData.addressHistory]
          sortAddresses(sorted)
          addressHistory.value = sorted
        }
      }

      await nextTick()
      isInitialized.value = true
    } finally {
      isHydrating = false
    }

    autoPromoteChecklistStatuses()
  }

  /** Saves current store state (including per-profile vaultFiles) to IndexedDB. */
  async function saveToStorage() {
    if (!isInitialized.value || isHydrating) return
    const payload = {
      lifeInUk: lifeInUk.value,
      englishTest: englishTest.value,
      nationalInsurance: nationalInsurance.value,
      residenceChecklist: residenceChecklist.value,
      addressHistory: addressHistory.value,
      vaultFiles: uploadedFiles.value,
    }
    await dbService.setItem(STORAGE_KEY, payload)
    if (lastPersistenceError.value) {
      lastPersistenceError.value = null
    }
  }

  function updateLifeInUk(payload) {
    lifeInUk.value = { ...lifeInUk.value, ...payload }
  }

  function updateEnglishTest(payload) {
    englishTest.value = applyEnglishTestPatch(
      englishTest.value,
      payload,
      requiredEnglishLevel.value,
    )
  }

  function updateNationalInsurance(payload) {
    const updated = { ...nationalInsurance.value, ...payload }
    if (payload && payload.number !== undefined) {
      const formatted = formatNin(payload.number)
      updated.number = formatted
      if (
        formatted.trim().length > 0 &&
        (!payload.status || payload.status === 'not_applied' || payload.status === 'applied')
      ) {
        updated.status = 'received'
      } else if (
        formatted.trim().length === 0 &&
        payload.status === undefined &&
        updated.status === 'received'
      ) {
        updated.status = 'not_applied'
      }
    } else if (
      updated.number &&
      updated.number.trim().length > 0 &&
      (!payload || !payload.status)
    ) {
      updated.status = 'received'
    }
    nationalInsurance.value = updated
  }

  function updateDocumentItem(year, itemId, updates) {
    if (!residenceChecklist.value[year]) return
    const index = residenceChecklist.value[year].findIndex((item) => item.id === itemId)
    if (index !== -1) {
      residenceChecklist.value[year][index] = {
        ...residenceChecklist.value[year][index],
        ...updates,
      }
    }
  }

  function addCustomDocumentItem(year, { title, category }) {
    if (!residenceChecklist.value[year]) {
      residenceChecklist.value[year] = []
    }
    const newItem = {
      id: generateId('custom'),
      title: title.trim(),
      category: category ? category.trim() : 'Custom Evidence',
      status: 'pending',
      notes: '',
      dateCollected: '',
      isCustom: true,
    }
    residenceChecklist.value[year].push(newItem)
  }

  async function deleteDocumentItem(year, itemId) {
    if (!residenceChecklist.value[year]) return
    const prevChecklist = cloneState(residenceChecklist.value)
    const prevFiles = cloneState(uploadedFiles.value)
    try {
      await runWithSuppressedWatchers(
        () => {
          residenceChecklist.value[year] = residenceChecklist.value[year].filter(
            (item) => item.id !== itemId,
          )
          const targetYear = Number(year)
          for (const file of uploadedFiles.value) {
            if (Number(file.linkedYear) === targetYear && file.linkedItemId === itemId) {
              file.linkedYear = null
              file.linkedItemId = null
            }
          }
        },
        () => {
          residenceChecklist.value = prevChecklist
          uploadedFiles.value = prevFiles
        },
      )
    } catch (err) {
      rethrowIfQuotaError(err)
    }
  }

  function addAddress(addressObj) {
    const newAddress = {
      id: generateId('addr'),
      addressLine1: addressObj.addressLine1 ? addressObj.addressLine1.trim() : '',
      addressLine2: addressObj.addressLine2 ? addressObj.addressLine2.trim() : '',
      city: addressObj.city ? addressObj.city.trim() : '',
      postcode: addressObj.postcode ? addressObj.postcode.trim().toUpperCase() : '',
      startDate: addressObj.startDate || '',
      endDate: addressObj.isCurrent ? '' : addressObj.endDate || '',
      isCurrent: !!addressObj.isCurrent,
      housingStatus: addressObj.housingStatus || 'rented',
      notes: addressObj.notes ? addressObj.notes.trim() : '',
    }

    if (newAddress.isCurrent) {
      addressHistory.value.forEach((addr) => {
        addr.isCurrent = false
      })
    }

    addressHistory.value.push(newAddress)
    sortAddresses(addressHistory.value)
    return newAddress
  }

  function updateAddress(id, addressObj) {
    const index = addressHistory.value.findIndex((a) => a.id === id)
    if (index === -1) return

    const existing = addressHistory.value[index]
    const nextIsCurrent =
      addressObj.isCurrent !== undefined ? !!addressObj.isCurrent : existing.isCurrent

    if (nextIsCurrent) {
      addressHistory.value.forEach((addr) => {
        if (addr.id !== id) addr.isCurrent = false
      })
    }

    addressHistory.value[index] = {
      ...existing,
      addressLine1:
        addressObj.addressLine1 !== undefined
          ? String(addressObj.addressLine1 || '').trim()
          : existing.addressLine1,
      addressLine2:
        addressObj.addressLine2 !== undefined
          ? String(addressObj.addressLine2 || '').trim()
          : existing.addressLine2,
      city: addressObj.city !== undefined ? String(addressObj.city || '').trim() : existing.city,
      postcode:
        addressObj.postcode !== undefined
          ? String(addressObj.postcode || '')
              .trim()
              .toUpperCase()
          : existing.postcode,
      startDate:
        addressObj.startDate !== undefined ? addressObj.startDate || '' : existing.startDate,
      endDate: nextIsCurrent
        ? ''
        : addressObj.endDate !== undefined
          ? addressObj.endDate || ''
          : existing.endDate,
      isCurrent: nextIsCurrent,
      housingStatus:
        addressObj.housingStatus !== undefined
          ? addressObj.housingStatus || 'rented'
          : existing.housingStatus,
      notes:
        addressObj.notes !== undefined ? String(addressObj.notes || '').trim() : existing.notes,
    }

    sortAddresses(addressHistory.value)
  }

  async function deleteAddress(id) {
    const prevAddresses = cloneState(addressHistory.value)
    const prevFiles = cloneState(uploadedFiles.value)
    try {
      await runWithSuppressedWatchers(
        () => {
          addressHistory.value = addressHistory.value.filter((a) => a.id !== id)
          // Unlink any documents linked to this address
          for (const file of uploadedFiles.value) {
            if (file.linkedAddressId === id) {
              file.linkedAddressId = null
            }
          }
        },
        () => {
          addressHistory.value = prevAddresses
          uploadedFiles.value = prevFiles
        },
      )
    } catch (err) {
      rethrowIfQuotaError(err)
    }
  }

  /**
   * Automatically promotes checklist item status from 'pending' to 'collected'
   * if one or more document files are linked to that item (unless already 'verified').
   *
   * @param {boolean} [persist=true] - Pass false when the caller immediately awaits saveToStorage().
   */
  function autoPromoteChecklistStatuses(persist = true) {
    if (!uploadedFiles.value || !residenceChecklist.value) return
    const linkedSet = new Set()
    uploadedFiles.value.forEach((f) => {
      if (f.linkedYear && f.linkedItemId) {
        linkedSet.add(`${f.linkedYear}_${f.linkedItemId}`)
      }
    })

    let changed = false
    for (let year = 1; year <= 5; year++) {
      const items = residenceChecklist.value[year]
      if (Array.isArray(items)) {
        items.forEach((item) => {
          if (linkedSet.has(`${year}_${item.id}`) && item.status === 'pending') {
            item.status = 'collected'
            if (!item.dateCollected) {
              item.dateCollected = new Date().toISOString().split('T')[0]
            }
            changed = true
          }
        })
      }
    }
    if (changed && persist) {
      persistInBackground()
    }
  }

  // ── File Management Actions ──────────────────────────────────────────

  /**
   * Uploads a file to IndexedDB using canonical SHA-256 content addressing and updates
   * the active profile's vaultFiles list.
   * - Blocks 0-byte and >10 MB files with structured errors.
   * - Blocks duplicate filenames before reading bytes (unless dangling blob can be healed).
   * - Blocks duplicate content by canonical SHA-256 hash, naming the existing matching file.
   * - Heals a dangling vault entry in-place when incoming bytes match `existing.id` and its blob is absent.
   *
   * @param {File} browserFile - Browser File object from input.
   * @param {string} folderId - Target folder ID.
   * @param {Object} [options] - Optional linked item info.
   * @returns {Promise<Object>} Created (or healed) file entry.
   */
  async function uploadFile(browserFile, folderId, options = {}) {
    if (isHydrating) {
      throw new Error('Profile switch in progress. Please try again.')
    }

    if (!browserFile || typeof browserFile.size !== 'number' || browserFile.size === 0) {
      throw createVaultError(
        VAULT_ERROR_CODES.FILE_EMPTY,
        'File is empty (0 bytes) and cannot be uploaded.',
      )
    }

    if (!isSafeFileName(browserFile.name)) {
      throw createVaultError(
        VAULT_ERROR_CODES.INVALID_FILENAME,
        `File name "${browserFile.name}" contains invalid path characters.`,
        { fileName: browserFile.name },
      )
    }

    if (browserFile.size > fileStorage.MAX_FILE_SIZE) {
      throw createVaultError(
        VAULT_ERROR_CODES.FILE_TOO_LARGE,
        `File exceeds maximum size of ${fileStorage.formatFileSize(fileStorage.MAX_FILE_SIZE)}`,
        { maxSize: fileStorage.MAX_FILE_SIZE },
      )
    }

    const startGen = storeGeneration
    const trimmedLowerName = browserFile.name.trim().toLowerCase()
    const existingByName = uploadedFiles.value.find(
      (f) => f.name.trim().toLowerCase() === trimmedLowerName,
    )
    if (existingByName && (await fileStorage.hasBlob(existingByName.id))) {
      throw createDuplicateFilenameError(existingByName.name)
    }

    const data = await fileStorage.readFileAsArrayBuffer(browserFile)
    if (!data || data.byteLength === 0) {
      throw createVaultError(
        VAULT_ERROR_CODES.FILE_EMPTY,
        'File is empty (0 bytes) and cannot be uploaded.',
      )
    }

    const id = await toCanonicalBlobId(data)
    const mimeType = normalizeAllowedMimeType(browserFile.type, browserFile.name)

    if (storeGeneration !== startGen || isHydrating) {
      throw new Error('Active profile changed during upload. Upload cancelled.')
    }

    const existingById = uploadedFiles.value.find((f) => f.id === id)
    if (existingById) {
      const blobPresent = await fileStorage.hasBlob(existingById.id)
      if (storeGeneration !== startGen || isHydrating) {
        throw new Error('Active profile changed during upload. Upload cancelled.')
      }
      if (!blobPresent) {
        await fileStorage.saveBlobIfAbsent({
          id,
          mimeType,
          size: data.byteLength,
          data,
          uploadedAt: existingById.uploadedAt || new Date().toISOString(),
        })
        return { ...existingById, healed: true }
      }
      throw createVaultError(
        VAULT_ERROR_CODES.DUPLICATE_CONTENT,
        `This file is already in your vault as "${existingById.name}".`,
        { existingName: existingById.name },
      )
    }

    if (existingByName) {
      throw createDuplicateFilenameError(existingByName.name)
    }

    const uploadedAt = new Date().toISOString()
    let written = false
    try {
      const res = await fileStorage.saveBlobIfAbsent({
        id,
        mimeType,
        size: data.byteLength,
        data,
        uploadedAt,
      })
      written = res.written
    } catch (err) {
      rethrowIfQuotaError(err)
    }

    const cleanupWrittenBlob = async () => {
      if (written) {
        await vaultService.gcUnreferencedBlobs([id]).catch((gcErr) => {
          console.warn('Failed to roll back newly written blob after upload error:', gcErr)
        })
      }
    }

    // Abort and GC if the active profile changed or switched mid-upload
    if (storeGeneration !== startGen || isHydrating) {
      await cleanupWrittenBlob()
      throw new Error('Active profile changed during upload. Upload cancelled.')
    }

    // Re-check duplicates synchronously before pushing to guard against concurrent uploads
    const dupByIdNow = uploadedFiles.value.find((f) => f.id === id)
    if (dupByIdNow) {
      await cleanupWrittenBlob()
      throw createVaultError(
        VAULT_ERROR_CODES.DUPLICATE_CONTENT,
        `This file is already in your vault as "${dupByIdNow.name}".`,
        { existingName: dupByIdNow.name },
      )
    }
    const dupByNameNow = uploadedFiles.value.find(
      (f) => f.name.trim().toLowerCase() === trimmedLowerName,
    )
    if (dupByNameNow) {
      await cleanupWrittenBlob()
      throw createDuplicateFilenameError(dupByNameNow.name)
    }

    const vaultEntry = normalizeVaultEntry({
      id,
      name: browserFile.name,
      folderId: sanitizeFolderId(folderId),
      mimeType,
      size: data.byteLength,
      uploadedAt,
      notes: options.notes || '',
      linkedYear: options.linkedYear || null,
      linkedItemId: options.linkedItemId || null,
      linkedAddressId: options.linkedAddressId || null,
    })

    const prevChecklistSnapshot = cloneState(residenceChecklist.value)
    try {
      await runWithSuppressedWatchers(
        () => {
          uploadedFiles.value.push(vaultEntry)
          autoPromoteChecklistStatuses(false)
        },
        () => {
          uploadedFiles.value = uploadedFiles.value.filter((f) => f.id !== id)
          residenceChecklist.value = prevChecklistSnapshot
        },
      )
    } catch (err) {
      await cleanupWrittenBlob()
      rethrowIfQuotaError(err)
    }

    return { ...vaultEntry, data }
  }

  /**
   * Removes a file link from the active profile and garbage-collects the underlying
   * IndexedDB blob if zero profiles reference it.
   *
   * @param {string} fileId - File ID to remove.
   */
  async function deleteUploadedFile(fileId) {
    const prevFiles = cloneState(uploadedFiles.value)
    uploadedFiles.value = uploadedFiles.value.filter((f) => f.id !== fileId)
    try {
      await saveToStorage()
    } catch (err) {
      uploadedFiles.value = prevFiles
      rethrowIfQuotaError(err)
    }
    await vaultService.gcUnreferencedBlobs([fileId])
  }

  async function mutateFileWithRollback(fileId, mutateFn) {
    const file = uploadedFiles.value.find((f) => f.id === fileId)
    if (!file) return
    const prevSnapshot = { ...file }
    mutateFn(file)
    try {
      await saveToStorage()
    } catch (err) {
      Object.assign(file, prevSnapshot)
      rethrowIfQuotaError(err)
    }
  }

  /**
   * Moves a file to a different folder in the active profile.
   * @param {string} fileId - File ID.
   * @param {string} newFolderId - Target folder ID.
   */
  async function moveFile(fileId, newFolderId) {
    await mutateFileWithRollback(fileId, (file) => {
      file.folderId = sanitizeFolderId(newFolderId)
    })
  }

  /**
   * Renames a file in the active profile.
   * @param {string} fileId - File ID.
   * @param {string} newName - New display name.
   */
  async function renameFile(fileId, newName) {
    const cleanName = typeof newName === 'string' ? newName.trim() : ''
    if (!isSafeFileName(cleanName)) {
      throw createVaultError(
        VAULT_ERROR_CODES.INVALID_FILENAME,
        `File name "${newName}" contains invalid path characters.`,
        { fileName: newName },
      )
    }
    const duplicate = uploadedFiles.value.find(
      (f) => f.id !== fileId && f.name.trim().toLowerCase() === cleanName.toLowerCase(),
    )
    if (duplicate) {
      throw createDuplicateFilenameError(duplicate.name)
    }

    await mutateFileWithRollback(fileId, (file) => {
      file.name = cleanName
    })
  }

  /**
   * Updates notes on a file in the active profile.
   * @param {string} fileId - File ID.
   * @param {string} notes - New notes text.
   */
  async function updateFileNotes(fileId, notes) {
    await mutateFileWithRollback(fileId, (file) => {
      file.notes = notes
    })
  }

  /**
   * Links a file to a specific residence checklist item.
   * @param {string} fileId - File ID.
   * @param {number} year - Residence year (1-5).
   * @param {string} itemId - Checklist item ID.
   */
  async function linkFileToChecklist(fileId, year, itemId) {
    const file = uploadedFiles.value.find((f) => f.id === fileId)
    if (file) {
      const prevLinks = {
        linkedYear: file.linkedYear,
        linkedItemId: file.linkedItemId,
        linkedAddressId: file.linkedAddressId,
      }
      const prevChecklist = cloneState(residenceChecklist.value)
      try {
        await runWithSuppressedWatchers(
          () => {
            file.linkedYear = year
            file.linkedItemId = itemId
            file.linkedAddressId = null
            autoPromoteChecklistStatuses(false)
          },
          () => {
            Object.assign(file, prevLinks)
            residenceChecklist.value = prevChecklist
          },
        )
      } catch (err) {
        rethrowIfQuotaError(err)
      }
    }
  }

  /**
   * Links a file to a specific UK address entry.
   * @param {string} fileId - File ID.
   * @param {string} addressId - Address record ID.
   */
  async function linkFileToAddress(fileId, addressId) {
    await mutateFileWithRollback(fileId, (file) => {
      file.linkedYear = null
      file.linkedItemId = null
      file.linkedAddressId = addressId
    })
  }

  /**
   * Unlinks a file from its checklist item or address.
   * @param {string} fileId - File ID.
   */
  async function unlinkFileFromChecklist(fileId) {
    await mutateFileWithRollback(fileId, (file) => {
      file.linkedYear = null
      file.linkedItemId = null
      file.linkedAddressId = null
    })
  }

  /**
   * Retrieves the active profile's file metadata merged with its binary blob data.
   * Returns null if the entry or underlying blob is missing.
   *
   * @param {string} fileId - File ID.
   * @returns {Promise<Object|null>} Merged file record or null.
   */
  async function getFullFileRecord(fileId) {
    const entry = uploadedFiles.value.find((f) => f.id === fileId)
    if (!entry) return null
    const blob = await fileStorage.getFile(fileId)
    if (!blob || !blob.data) return null
    return {
      ...entry,
      data: blob.data,
    }
  }

  function applyImportedDocSections(data, vaultFilesForSanitize) {
    if (!data || typeof data !== 'object') return 0
    const docObj = data.documents && typeof data.documents === 'object' ? data.documents : data
    let importedCount = 0

    if (docObj.lifeInUk && typeof docObj.lifeInUk === 'object') {
      lifeInUk.value = {
        ...lifeInUk.value,
        ...docObj.lifeInUk,
        testDate: normalizeDate(docObj.lifeInUk.testDate || docObj.lifeInUk.test_date || ''),
      }
      importedCount++
    }

    if (docObj.englishTest && typeof docObj.englishTest === 'object') {
      const rawEng = {
        ...docObj.englishTest,
        testDate: normalizeDate(docObj.englishTest.testDate || docObj.englishTest.test_date || ''),
      }
      const normalized = normalizeEnglishTestRecord(rawEng, requiredEnglishLevel.value)
      englishTest.value = syncEnglishTestToRequiredLevel(normalized, requiredEnglishLevel.value)
      importedCount++
    }

    if (docObj.nationalInsurance && typeof docObj.nationalInsurance === 'object') {
      const formattedNum = formatNin(docObj.nationalInsurance.number)
      let ninStatus = docObj.nationalInsurance.status || nationalInsurance.value.status
      if (
        formattedNum.trim().length > 0 &&
        (!ninStatus || ninStatus === 'not_applied' || ninStatus === 'applied')
      ) {
        ninStatus = 'received'
      }
      nationalInsurance.value = {
        ...nationalInsurance.value,
        ...docObj.nationalInsurance,
        number: formattedNum,
        status: ninStatus,
      }
      importedCount++
    }

    if (docObj.residenceChecklist && typeof docObj.residenceChecklist === 'object') {
      residenceChecklist.value = sanitizeResidenceChecklist(
        docObj.residenceChecklist,
        vaultFilesForSanitize,
      )
      importedCount++
    }

    const rawAddresses = Array.isArray(docObj.addressHistory)
      ? docObj.addressHistory
      : Array.isArray(docObj.addresses)
        ? docObj.addresses
        : null

    if (rawAddresses) {
      const validAddresses = rawAddresses
        .map((item) => {
          if (!item || typeof item !== 'object') return null
          const startDate = normalizeDate(item.startDate || item.start_date || '')
          const isCurrent = !!item.isCurrent || !!item.is_current
          const endDate = isCurrent ? '' : normalizeDate(item.endDate || item.end_date || '')
          return {
            id: item.id || generateId('addr'),
            addressLine1: item.addressLine1
              ? String(item.addressLine1).trim()
              : item.address_line_1
                ? String(item.address_line_1).trim()
                : '',
            addressLine2: item.addressLine2
              ? String(item.addressLine2).trim()
              : item.address_line_2
                ? String(item.address_line_2).trim()
                : '',
            city: item.city ? String(item.city).trim() : '',
            postcode: item.postcode ? String(item.postcode).trim().toUpperCase() : '',
            startDate,
            endDate,
            isCurrent,
            housingStatus: item.housingStatus || item.housing_status || 'rented',
            notes: item.notes ? String(item.notes).trim() : '',
          }
        })
        .filter(Boolean)

      sortAddresses(validAddresses)
      addressHistory.value = validAddresses
      importedCount++
    }

    return importedCount
  }

  /**
   * Synchronous standalone `.yaml` import (keeps backupService.importBackup backward-compatible).
   * Preserves existing vaultFiles while pruning links orphaned by replaced checklist/addresses.
   */
  function importData(data, { persist = true } = {}) {
    if (!data || typeof data !== 'object') return false
    let importedCount = 0
    mutateWithoutWatcher(() => {
      importedCount = applyImportedDocSections(data, uploadedFiles.value)
      uploadedFiles.value = sanitizeVaultLinksForProfile(uploadedFiles.value, {
        residenceChecklist: residenceChecklist.value,
        addressHistory: addressHistory.value,
      })
    })
    if (persist) {
      persistInBackground()
    }
    return importedCount > 0
  }

  /**
   * Staged async ZIP import commit: replaces active profile's vaultFiles alongside
   * YAML document sections, sanitizing checklist items against incoming files,
   * and awaiting persistence with quota rethrow.
   */
  async function importDataWithVault(data, newVaultFiles) {
    const safeVault = Array.isArray(newVaultFiles) ? newVaultFiles.map(normalizeVaultEntry) : []

    const prevSnapshot = captureSnapshot()
    let importedCount = 0

    try {
      await runWithSuppressedWatchers(
        () => {
          importedCount = data ? applyImportedDocSections(data, safeVault) : 0
          uploadedFiles.value = sanitizeVaultLinksForProfile(safeVault, {
            residenceChecklist: residenceChecklist.value,
            addressHistory: addressHistory.value,
          })
          autoPromoteChecklistStatuses(false)
        },
        () => {
          applySnapshot(prevSnapshot)
        },
      )
    } catch (err) {
      rethrowIfQuotaError(err)
    }

    return importedCount > 0
  }

  async function resetAll() {
    const prevSnapshot = captureSnapshot()
    const priorIds = uploadedFiles.value.map((f) => f && f.id).filter(Boolean)
    try {
      await runWithSuppressedWatchers(
        () => {
          lifeInUk.value = createDefaultLifeInUk()
          englishTest.value = getDefaultEnglishTest(requiredEnglishLevel.value)
          nationalInsurance.value = createDefaultNationalInsurance()
          residenceChecklist.value = getDefaultResidenceChecklist()
          addressHistory.value = []
          uploadedFiles.value = []
        },
        () => {
          applySnapshot(prevSnapshot)
        },
      )
    } catch (err) {
      rethrowIfQuotaError(err)
    }
    if (priorIds.length > 0) {
      await vaultService.gcUnreferencedBlobs(priorIds)
    }
  }

  const isLifeInUkPassed = computed(() => lifeInUk.value.status === 'passed')
  const isEnglishLevelMismatch = computed(() =>
    checkEnglishLevelMismatch(englishTest.value, requiredEnglishLevel.value),
  )
  const isEnglishPassed = computed(() =>
    isEnglishRequirementMet(englishTest.value, requiredEnglishLevel.value),
  )

  const residenceStats = computed(() => {
    let totalItems = 0
    let collectedItems = 0
    let verifiedItems = 0

    const perYear = {}

    for (let year = 1; year <= 5; year++) {
      const items = residenceChecklist.value[year] || []
      const yTotal = items.length
      const yCollected = items.filter(
        (i) => i.status === 'collected' || i.status === 'verified',
      ).length
      const yVerified = items.filter((i) => i.status === 'verified').length

      totalItems += yTotal
      collectedItems += yCollected
      verifiedItems += yVerified

      perYear[year] = {
        total: yTotal,
        collected: yCollected,
        verified: yVerified,
        percent: yTotal > 0 ? Math.round((yCollected / yTotal) * 100) : 0,
      }
    }

    const overallPercent = totalItems > 0 ? Math.round((collectedItems / totalItems) * 100) : 0

    return {
      totalItems,
      collectedItems,
      verifiedItems,
      overallPercent,
      perYear,
    }
  })

  const overallReadinessPercent = computed(() => {
    let score = 0
    let total = 4

    if (isLifeInUkPassed.value) score += 1
    else if (lifeInUk.value.status === 'scheduled') score += 0.5

    if (isEnglishPassed.value) score += 1
    else if (englishTest.value.status === 'scheduled' && !isEnglishLevelMismatch.value) score += 0.5

    score += residenceStats.value.overallPercent / 100

    if (addressHistory.value.length > 0) score += 1

    return Math.round((score / total) * 100)
  })

  /** Total storage used by uploaded files in bytes */
  const totalFileStorageBytes = computed(() => {
    return uploadedFiles.value.reduce((sum, f) => sum + (f.size || 0), 0)
  })

  /** File count per folder */
  const fileCountByFolder = computed(() => {
    const counts = {}
    folders.value.forEach((f) => {
      counts[f.id] = 0
    })
    uploadedFiles.value.forEach((f) => {
      if (counts[f.folderId] !== undefined) counts[f.folderId]++
      else counts[f.folderId] = 1
    })
    return counts
  })

  const filesByChecklistKey = computed(() => {
    const map = new Map()
    for (const f of uploadedFiles.value) {
      if (f.linkedYear && f.linkedItemId) {
        const key = `${f.linkedYear}_${f.linkedItemId}`
        let list = map.get(key)
        if (!list) {
          list = []
          map.set(key, list)
        }
        list.push(f)
      }
    }
    return map
  })

  const filesByAddressId = computed(() => {
    const map = new Map()
    for (const f of uploadedFiles.value) {
      if (f.linkedAddressId) {
        let list = map.get(f.linkedAddressId)
        if (!list) {
          list = []
          map.set(f.linkedAddressId, list)
        }
        list.push(f)
      }
    }
    return map
  })

  /** Files linked to a specific checklist item */
  function getFilesForItem(year, itemId) {
    const list = filesByChecklistKey.value.get(`${year}_${itemId}`)
    return list ? list.slice() : []
  }

  /** Files linked to a specific address entry */
  function getFilesForAddress(addressId) {
    const list = filesByAddressId.value.get(addressId)
    return list ? list.slice() : []
  }

  watch(
    [requiredEnglishLevel, () => absentsStore.isInitialized],
    ([newLevel, absentsReady], [oldLevel, oldAbsentsReady]) => {
      if (!isInitialized.value || isHydrating) return
      const levelChanged = newLevel !== oldLevel
      const absentsJustReady = absentsReady && !oldAbsentsReady
      if (!levelChanged && !absentsJustReady) return
      const next = syncEnglishTestToRequiredLevel(englishTest.value, newLevel)
      if (next !== englishTest.value) {
        englishTest.value = next
      }
    },
  )

  function persistInBackground() {
    saveToStorage().catch((err) => {
      lastPersistenceError.value = err
      console.error('documentsStore background persistence failed:', err)
    })
  }

  function persistFromWatcher() {
    if (watcherSuppressCount > 0) return
    persistInBackground()
  }

  watch(lifeInUk, persistFromWatcher, { deep: true })
  watch(englishTest, persistFromWatcher, { deep: true })
  watch(nationalInsurance, persistFromWatcher, { deep: true })
  watch(residenceChecklist, persistFromWatcher, { deep: true })
  watch(addressHistory, persistFromWatcher, { deep: true })

  return {
    isInitialized,
    lastPersistenceError,
    prepareReload,
    initStore,
    getGeneration,
    captureSnapshot,
    restoreSnapshot,
    lifeInUk,
    englishTest,
    nationalInsurance,
    residenceChecklist,
    addressHistory,
    uploadedFiles,
    folders,
    updateLifeInUk,
    updateEnglishTest,
    updateNationalInsurance,
    updateDocumentItem,
    addCustomDocumentItem,
    deleteDocumentItem,
    addAddress,
    updateAddress,
    deleteAddress,
    uploadFile,
    deleteUploadedFile,
    moveFile,
    renameFile,
    updateFileNotes,
    linkFileToChecklist,
    linkFileToAddress,
    unlinkFileFromChecklist,
    getFullFileRecord,
    getFilesForItem,
    getFilesForAddress,
    resetAll,
    importData,
    importDataWithVault,
    saveToStorage,
    isLifeInUkPassed,
    isEnglishPassed,
    isEnglishLevelMismatch,
    englishRequirementInfo,
    requiredEnglishLevel,
    residenceStats,
    overallReadinessPercent,
    totalFileStorageBytes,
    fileCountByFolder,
  }
})
