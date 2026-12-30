/**
 * Pure Document Vault Utilities — zero Pinia and zero IndexedDB imports.
 *
 * Centralizes folder validation, ZIP path traversal protection, MIME allowlist normalization,
 * vault entry normalization, deterministic filename conflict resolution, and link sanitization.
 */

import {
  ALLOWED_MIME_TYPES_SET,
  VALID_FOLDER_IDS,
  isStandardChecklistItemId,
  canonicalizeChecklistItemId,
} from '../constants/documents.js'

/**
 * Creates a fresh empty documents metadata payload with initialized `vaultFiles`.
 *
 * @returns {{ vaultFiles: Array }}
 */
export function createEmptyDocumentsPayload() {
  return { vaultFiles: [] }
}

/**
 * Creates a fresh empty profile payload.
 *
 * @returns {Object}
 */
export function createEmptyProfilePayload() {
  return {
    absences: [],
    visaStartDate: '',
    visaExpiryDate: '',
    ukArrivalDate: '',
    ilrApprovedDate: '',
    documents: createEmptyDocumentsPayload(),
  }
}

const EXTENSION_MIME_MAP = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.txt': 'text/plain',
}

/**
 * Clamps a folder ID to the predefined allowed set, defaulting to 'other'.
 *
 * @param {any} folderId
 * @returns {string}
 */
export function sanitizeFolderId(folderId) {
  if (typeof folderId !== 'string') return 'other'
  const clean = folderId.trim()
  return VALID_FOLDER_IDS.has(clean) ? clean : 'other'
}

/**
 * Validates that a display filename does not contain path separators, null bytes,
 * or dot-only traversal names (`.` / `..`). Allows multi-dot filenames such as `report..final.pdf`.
 *
 * @param {any} name
 * @returns {boolean}
 */
export function isSafeFileName(name) {
  if (typeof name !== 'string') return false
  const trimmed = name.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..') return false
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) return false
  return true
}

/**
 * Validates that a single folder segment does not contain path separators, null bytes,
 * or dot-only traversal segments (`.` / `..`).
 *
 * @param {any} folderId
 * @returns {boolean}
 */
export function isSafeFolderSegment(folderId) {
  if (typeof folderId !== 'string') return false
  if (!folderId || folderId === '.' || folderId === '..') return false
  if (folderId.includes('/') || folderId.includes('\\') || folderId.includes('\0')) return false
  return true
}

/**
 * Validates that a ZIP relative path cannot traverse directories or escape the archive root.
 *
 * @param {any} relPath
 * @returns {boolean}
 */
export function isSafeZipRelativePath(relPath) {
  if (typeof relPath !== 'string') return false
  if (!relPath || relPath.includes('\0')) return false
  if (relPath.startsWith('/') || relPath.startsWith('\\')) return false
  if (relPath.includes('\\')) return false
  if (/^[a-zA-Z]:/.test(relPath)) return false

  const segments = relPath.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return false
    }
  }
  return true
}

/**
 * Normalizes a file MIME type against the allowed document/image allowlist.
 * Disallowed active content types (e.g. text/html, image/svg+xml) are downgraded to
 * 'application/octet-stream'.
 *
 * @param {string} mimeType
 * @param {string} [fileName='']
 * @returns {string}
 */
export function normalizeAllowedMimeType(mimeType, fileName = '') {
  const normalized = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : ''

  if (normalized && ALLOWED_MIME_TYPES_SET.has(normalized)) {
    return normalized
  }

  if (!normalized || normalized === 'application/octet-stream') {
    const lowerName = typeof fileName === 'string' ? fileName.trim().toLowerCase() : ''
    const dotIdx = lowerName.lastIndexOf('.')
    if (dotIdx > 0) {
      const ext = lowerName.slice(dotIdx)
      if (EXTENSION_MIME_MAP[ext]) {
        return EXTENSION_MIME_MAP[ext]
      }
    }
  }

  return 'application/octet-stream'
}

/**
 * Normalizes a per-profile vault file entry into the canonical metadata schema.
 *
 * @param {Object} raw
 * @returns {Object}
 */
export function normalizeVaultEntry(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const name = typeof src.name === 'string' ? src.name.trim() : 'unnamed'
  const yearNum = Number(src.linkedYear)
  const linkedYear =
    Number.isInteger(yearNum) && yearNum >= 1 && yearNum <= 5 && src.linkedItemId ? yearNum : null
  const linkedItemId =
    linkedYear && typeof src.linkedItemId === 'string' && src.linkedItemId.trim()
      ? src.linkedItemId.trim()
      : null
  const linkedAddressId =
    !linkedItemId && typeof src.linkedAddressId === 'string' && src.linkedAddressId.trim()
      ? src.linkedAddressId.trim()
      : null

  return {
    id: typeof src.id === 'string' ? src.id : '',
    name: name || 'unnamed',
    folderId: sanitizeFolderId(src.folderId),
    notes: typeof src.notes === 'string' ? src.notes : '',
    linkedYear,
    linkedItemId,
    linkedAddressId,
    mimeType: normalizeAllowedMimeType(src.mimeType, name),
    size: typeof src.size === 'number' && Number.isFinite(src.size) && src.size >= 0 ? src.size : 0,
    uploadedAt:
      typeof src.uploadedAt === 'string' && src.uploadedAt
        ? src.uploadedAt
        : new Date().toISOString(),
  }
}

/**
 * Resolves a filename unique within `existingEntries` using case-insensitive matching.
 * Splits extension on the last dot while treating leading dotfiles (e.g. `.env`) as extensionless.
 * Appends ` (2)`, ` (3)`, ... until unique.
 *
 * @param {string} desiredName
 * @param {Array<{name: string}>} existingEntries
 * @returns {string}
 */
export function resolveUniqueFilename(desiredName, existingEntries) {
  const cleanDesired = (typeof desiredName === 'string' ? desiredName.trim() : '') || 'unnamed'
  const existingSet = new Set()
  if (Array.isArray(existingEntries)) {
    for (const entry of existingEntries) {
      if (entry && typeof entry.name === 'string') {
        existingSet.add(entry.name.trim().toLowerCase())
      }
    }
  }

  if (!existingSet.has(cleanDesired.toLowerCase())) {
    return cleanDesired
  }

  const lastDot = cleanDesired.lastIndexOf('.')
  const hasExt = lastDot > 0
  const base = hasExt ? cleanDesired.slice(0, lastDot) : cleanDesired
  const ext = hasExt ? cleanDesired.slice(lastDot) : ''

  let n = 2
  while (n < 100000) {
    const candidate = `${base} (${n})${ext}`
    if (!existingSet.has(candidate.toLowerCase())) {
      return candidate
    }
    n++
  }
  return `${base} (${Date.now()})${ext}`
}

/**
 * Sanitizes checklist and address links on vault entries against a profile's documents state.
 * - Preserves built-in checklist item links across all profiles.
 * - Preserves custom checklist item links only if present in profileDocuments.residenceChecklist[year].
 * - Clears both linkedYear and linkedItemId to null when linkedItemId is invalid.
 * - Preserves linkedAddressId only if present in profileDocuments.addressHistory.
 *
 * @param {Array<Object>} entries
 * @param {Object|null} profileDocuments
 * @returns {Array<Object>}
 */
export function sanitizeVaultLinksForProfile(entries, profileDocuments) {
  if (!Array.isArray(entries)) return []
  const docs = profileDocuments && typeof profileDocuments === 'object' ? profileDocuments : {}
  const checklist =
    docs.residenceChecklist && typeof docs.residenceChecklist === 'object'
      ? docs.residenceChecklist
      : null
  const addressIds = new Set(
    Array.isArray(docs.addressHistory)
      ? docs.addressHistory.map((a) => a && a.id).filter(Boolean)
      : [],
  )

  return entries.map((raw) => {
    const entry = normalizeVaultEntry(raw)
    if (entry.linkedItemId) {
      const year = entry.linkedYear
      const isStandard = isStandardChecklistItemId(year, entry.linkedItemId)
      const inChecklist =
        Boolean(checklist) &&
        Array.isArray(checklist[year]) &&
        checklist[year].some((item) => item && item.id === entry.linkedItemId)

      if (!isStandard && !inChecklist) {
        entry.linkedYear = null
        entry.linkedItemId = null
      } else if (isStandard) {
        entry.linkedItemId = canonicalizeChecklistItemId(year, entry.linkedItemId)
      }
    } else if (entry.linkedYear !== null) {
      entry.linkedYear = null
    }

    if (entry.linkedAddressId && !addressIds.has(entry.linkedAddressId)) {
      entry.linkedAddressId = null
    }

    return entry
  })
}

/**
 * Checks whether a vault file represents a PDF by MIME type or filename extension.
 *
 * @param {string} mimeType
 * @param {string} [fileName='']
 * @returns {boolean}
 */
export function isPdfFile(mimeType, fileName = '') {
  if (mimeType === 'application/pdf' || mimeType === 'application/x-pdf') return true
  if (fileName && String(fileName).toLowerCase().endsWith('.pdf')) return true
  return false
}

function getVaultFileDisplay(mimeType, fileName = '') {
  if (isPdfFile(mimeType, fileName)) {
    return { icon: 'mdi-file-pdf-box', color: 'error' }
  }
  if (!mimeType) {
    return { icon: 'mdi-file-outline', color: 'grey' }
  }
  if (mimeType.startsWith('image/')) {
    return { icon: 'mdi-file-image-outline', color: 'info' }
  }
  if (mimeType === 'text/plain') {
    return { icon: 'mdi-file-document-outline', color: 'secondary' }
  }
  return { icon: 'mdi-file-outline', color: 'grey' }
}

/**
 * Returns the MDI icon name for a vault file based on MIME type and filename.
 *
 * @param {string} mimeType
 * @param {string} [fileName='']
 * @returns {string}
 */
export function getVaultFileIcon(mimeType, fileName = '') {
  return getVaultFileDisplay(mimeType, fileName).icon
}

/**
 * Returns the Vuetify semantic color for a vault file icon based on MIME type and filename.
 *
 * @param {string} mimeType
 * @param {string} [fileName='']
 * @returns {string}
 */
export function getVaultFileColor(mimeType, fileName = '') {
  return getVaultFileDisplay(mimeType, fileName).color
}

/**
 * Resolves a localized folder label using the provided `$t` translator function.
 *
 * @param {string} folderId
 * @param {Function} translateFn
 * @returns {string}
 */
export function getVaultFolderLabel(folderId, translateFn) {
  if (!folderId) return ''
  const key = `document.folder_${folderId}`
  if (typeof translateFn === 'function') {
    const translated = translateFn(key)
    return translated !== key ? translated : folderId
  }
  return folderId
}
