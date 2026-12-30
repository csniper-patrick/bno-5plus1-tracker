/**
 * Shared Document Vault & Residence Checklist domain constants.
 * Single source of truth for allowed MIME types, folders, and built-in checklist item definitions.
 */

/** Allowed MIME types for document vault uploads and normalization */
export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'text/plain',
]

/** Set form of ALLOWED_MIME_TYPES for O(1) lookup */
export const ALLOWED_MIME_TYPES_SET = new Set(ALLOWED_MIME_TYPES)

/** Canonical structured error codes for Document Vault operations */
export const VAULT_ERROR_CODES = Object.freeze({
  FILE_EMPTY: 'FILE_EMPTY',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  DUPLICATE_FILENAME: 'DUPLICATE_FILENAME',
  DUPLICATE_CONTENT: 'DUPLICATE_CONTENT',
  INVALID_FILENAME: 'INVALID_FILENAME',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
})

/** Predefined folders for document vault organization */
export const DEFAULT_FOLDERS = [
  { id: 'year_1', label: 'Year 1', icon: 'mdi-numeric-1-circle-outline' },
  { id: 'year_2', label: 'Year 2', icon: 'mdi-numeric-2-circle-outline' },
  { id: 'year_3', label: 'Year 3', icon: 'mdi-numeric-3-circle-outline' },
  { id: 'year_4', label: 'Year 4', icon: 'mdi-numeric-4-circle-outline' },
  { id: 'year_5', label: 'Year 5', icon: 'mdi-numeric-5-circle-outline' },
  { id: 'life_in_uk', label: 'Life in UK', icon: 'mdi-book-education-outline' },
  { id: 'english_b1', label: 'English Language', icon: 'mdi-translate' },
  { id: 'addresses', label: 'Addresses', icon: 'mdi-home-city-outline' },
  { id: 'nhs', label: 'NHS', icon: 'mdi-hospital-building' },
  { id: 'other', label: 'Other', icon: 'mdi-folder-outline' },
]

/** Set of valid predefined folder IDs */
export const VALID_FOLDER_IDS = new Set(DEFAULT_FOLDERS.map((f) => f.id))

/** Standard default evidence item definitions (4 items per year) */
export const STANDARD_DEFAULT_ITEMS = [
  {
    idSuffix: 'council_tax',
    title: 'Council Tax Bill / Demand',
    category: 'Official & Government',
    importance: 'essential',
  },
  {
    idSuffix: 'p60_employment',
    title: 'P60 / Tax Return (SA302)',
    category: 'Tax & Employment',
    importance: 'essential',
  },
  {
    idSuffix: 'housing_proof',
    title: 'Tenancy Agreement / Mortgage Statement',
    category: 'Housing',
    importance: 'recommended',
  },
  {
    idSuffix: 'bank_statements',
    title: 'UK Bank Statements',
    category: 'Financial',
    importance: 'recommended',
  },
]

const STANDARD_ITEM_SUFFIXES = new Set(STANDARD_DEFAULT_ITEMS.map((i) => i.idSuffix))

/**
 * Checks whether an itemId corresponds to one of the built-in checklist items for a given year (1-5).
 *
 * @param {number|string} year - Residence year (1 to 5).
 * @param {string} itemId - Checklist item ID.
 * @returns {boolean} True if itemId is a standard built-in checklist item for that year.
 */
export function isStandardChecklistItemId(year, itemId) {
  const y = Number(year)
  if (!Number.isInteger(y) || y < 1 || y > 5 || typeof itemId !== 'string' || !itemId) {
    return false
  }
  const prefix = `year_${y}_`
  if (itemId.startsWith(prefix)) {
    return STANDARD_ITEM_SUFFIXES.has(itemId.slice(prefix.length))
  }
  return STANDARD_ITEM_SUFFIXES.has(itemId)
}

/**
 * Canonicalizes bare standard checklist item IDs (e.g. 'council_tax') into their
 * year-prefixed form (e.g. 'year_1_council_tax') so attachment lookups match reliably.
 *
 * @param {number|string} year - Residence year (1 to 5).
 * @param {string} itemId - Checklist item ID.
 * @returns {string}
 */
export function canonicalizeChecklistItemId(year, itemId) {
  const y = Number(year)
  if (!isStandardChecklistItemId(y, itemId)) return itemId
  const prefix = `year_${y}_`
  return itemId.startsWith(prefix) ? itemId : `${prefix}${itemId}`
}
