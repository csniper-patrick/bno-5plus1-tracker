/**
 * Pure document & qualification display helpers — zero Pinia and zero IndexedDB imports.
 */

const DOCUMENT_STATUS_COLORS = Object.freeze({
  verified: 'success',
  passed: 'success',
  collected: 'info',
  scheduled: 'info',
  pending: 'grey',
  not_started: 'grey',
})

/**
 * Returns the Vuetify semantic color for a document/qualification status badge.
 *
 * @param {string} status
 * @returns {'success'|'info'|'grey'}
 */
export function getDocumentStatusColor(status) {
  return DOCUMENT_STATUS_COLORS[status] || 'grey'
}

const DOCUMENT_STATUS_TEXT_KEYS = Object.freeze({
  verified: 'document.status_verified',
  collected: 'document.status_collected',
  pending: 'document.status_pending',
  passed: 'document.status_passed',
  scheduled: 'document.status_scheduled',
  not_started: 'document.status_not_started',
})

/**
 * Resolves a localized display label for a document/qualification status.
 *
 * @param {string} status
 * @param {Function} translateFn
 * @returns {string}
 */
export function getDocumentStatusText(status, translateFn) {
  const key = DOCUMENT_STATUS_TEXT_KEYS[status]
  if (key && typeof translateFn === 'function') {
    return translateFn(key)
  }
  return status
}

const CHECKLIST_ITEM_TITLE_KEYS = Object.freeze([
  ['council_tax', 'document.item_council_tax'],
  ['p60_employment', 'document.item_p60'],
  ['employer_letter', 'document.item_employer_letter'],
  ['bank_statements', 'document.item_bank'],
  ['housing_proof', 'document.item_housing'],
  ['utility_bill', 'document.item_utility'],
  ['payslips', 'document.item_payslips'],
  ['gp_nhs_letter', 'document.item_gp_nhs'],
])

/**
 * Resolves the localized title for a standard or legacy residence checklist item,
 * falling back to `item.title` for custom items.
 *
 * @param {Object|null|undefined} item
 * @param {Function} translateFn
 * @returns {string}
 */
export function getChecklistItemTitle(item, translateFn) {
  if (!item || !item.id) return ''
  for (const [suffix, key] of CHECKLIST_ITEM_TITLE_KEYS) {
    if (item.id.includes(suffix)) {
      return typeof translateFn === 'function' ? translateFn(key) : item.title || key
    }
  }
  return item.title
}
