import { Document, parse } from 'yaml'
import { generateId } from '../utils/id.js'
import { isAutoArrivalRecord } from '../utils/absence.js'
import { validateBackupData } from './schemaValidationService.js'

/**
 * Service for consolidating YAML backup generation, comment formatting, and backup parsing.
 */

const BACKUP_KEY_COMMENTS = Object.freeze({
  version: ' Backup Schema Version',
  exportedAt: ' ISO Timestamp when backup was generated',
  profile_name: ' Profile Name',
  visa_start_date: ' BNO Visa Start Date (YYYY-MM-DD)',
  visa_expiry_date: ' BNO Visa Expiry Date (YYYY-MM-DD), if custom/extended',
  uk_arrival_date: ' First UK Arrival Date under BNO Visa (YYYY-MM-DD)',
  ilr_approved_date: ' ILR Approved Date (YYYY-MM-DD), if already granted',
  absences: ' List of UK Absences (Travel History Log)',
  documents: ' Document & Qualification Tracker State',
})

const DOCUMENT_SECTION_COMMENTS = Object.freeze({
  lifeInUk: ' Life in the UK Test Status & Reference (status: not_started | scheduled | passed)',
  englishTest:
    ' English Language Requirement (type: selt | uk_degree | enic_statement | uk_school | previous_visa | exempt, level: B1 | B2)',
  nationalInsurance:
    ' National Insurance (NI) Record & Application Status (status: not_applied | applied | received)',
  residenceChecklist:
    ' 5-Year Continuous Residence Evidence Checklist (Years 1 to 5, importance: essential | recommended | supporting)',
  addressHistory:
    ' UK Address History Log (5-Year Residential History for SET(O) / Naturalisation)',
})

function applyYamlKeyComments(mapNode, commentMap) {
  if (!mapNode || !mapNode.items) return
  mapNode.items.forEach((pair, idx) => {
    const k = pair.key && pair.key.value !== undefined ? pair.key.value : pair.key
    if (commentMap[k]) {
      pair.key.commentBefore = commentMap[k]
    }
    if (idx > 0) {
      pair.key.spaceBefore = true
    }
  })
}

function getExportableUserAbsences(absentsStore) {
  return (absentsStore.absences || [])
    .filter((item) => !isAutoArrivalRecord(item))
    .map(mapAbsenceRecord)
}
function mapAbsenceRecord(item) {
  const record = {
    id: item.id || generateId(),
    startDate: item.startDate,
    endDate: item.endDate,
    dest: item.dest || '',
  }
  if (Array.isArray(item.stops) && item.stops.length >= 2) {
    record.stops = item.stops.map((s) => ({
      date: s.date || '',
      ...(s.dest ? { dest: s.dest } : {}),
    }))
  }
  return record
}

function resolveProfileName(profileNameOrStore, absentsStore) {
  if (typeof profileNameOrStore === 'string') {
    return profileNameOrStore
  }
  if (
    profileNameOrStore &&
    profileNameOrStore.activeProfile &&
    profileNameOrStore.activeProfile.name
  ) {
    return profileNameOrStore.activeProfile.name
  }
  if (profileNameOrStore && typeof profileNameOrStore.name === 'string') {
    return profileNameOrStore.name
  }
  if (absentsStore && absentsStore.profileName) {
    return absentsStore.profileName
  }
  return ''
}

/**
 * Generates a full application YAML backup string containing absence data and document tracker state with inline comments.
 *
 * @param {Object} absentsStore - Pinia absents store instance.
 * @param {Object} documentsStore - Pinia documents store instance.
 * @param {string|Object} [profileNameOrStore=''] - Active profile name or profile store.
 * @returns {string} Formatted YAML backup string.
 */
export function exportFullBackup(absentsStore, documentsStore, profileNameOrStore = '') {
  const profileName = resolveProfileName(profileNameOrStore, absentsStore)
  const userAbsences = getExportableUserAbsences(absentsStore)

  const doc = new Document()
  doc.commentBefore =
    ' BNO 5+1 Tracker - Full Data Backup\n' +
    ' Date format for all dates: YYYY-MM-DD\n' +
    ' Keep this file safe as a backup for your ILR & Naturalisation applications.'

  const rootData = {
    version: '1.0',
    exportedAt: new Date().toISOString(),
  }
  if (profileName) {
    rootData.profile_name = profileName
  }
  Object.assign(rootData, {
    visa_start_date: absentsStore.visaStartDate || '',
    visa_expiry_date: absentsStore.visaExpiryDate || '',
    uk_arrival_date: absentsStore.ukArrivalDate || '',
    ilr_approved_date: absentsStore.ilrApprovedDate || '',
    absences: userAbsences,
    documents: {
      lifeInUk: documentsStore.lifeInUk,
      englishTest: documentsStore.englishTest,
      nationalInsurance: documentsStore.nationalInsurance,
      residenceChecklist: documentsStore.residenceChecklist,
      addressHistory: documentsStore.addressHistory,
    },
  })

  const rootMap = doc.createNode(rootData)
  applyYamlKeyComments(rootMap, BACKUP_KEY_COMMENTS)
  if (rootMap && rootMap.items) {
    const docsPair = rootMap.items.find(
      (pair) =>
        (pair.key && pair.key.value !== undefined ? pair.key.value : pair.key) === 'documents',
    )
    if (docsPair && docsPair.value) {
      applyYamlKeyComments(docsPair.value, DOCUMENT_SECTION_COMMENTS)
    }
  }

  doc.contents = rootMap
  return doc.toString()
}

/**
 * Generates an absence-only YAML backup string.
 *
 * @param {Object} absentsStore - Pinia absents store instance.
 * @param {string|Object} [profileNameOrStore=''] - Active profile name or profile store.
 * @returns {string} Formatted YAML string.
 */
export function exportAbsencesBackup(absentsStore, profileNameOrStore = '') {
  const profileName = resolveProfileName(profileNameOrStore, absentsStore)
  const userAbsences = getExportableUserAbsences(absentsStore)

  const doc = new Document()
  doc.commentBefore =
    ' BNO 5+1 Absence Tracker - Data Export\n Format for all date fields: YYYY-MM-DD'

  const contentData = {}
  if (profileName) {
    contentData.profile_name = profileName
  }
  Object.assign(contentData, {
    visa_start_date: absentsStore.visaStartDate || '',
    visa_expiry_date: absentsStore.visaExpiryDate || '',
    uk_arrival_date: absentsStore.ukArrivalDate || '',
    ilr_approved_date: absentsStore.ilrApprovedDate || '',
    absences: userAbsences,
  })

  const contentMap = doc.createNode(contentData)
  applyYamlKeyComments(contentMap, {
    ...BACKUP_KEY_COMMENTS,
    visa_expiry_date: ' BNO Visa Expiry Date, if applicable (YYYY-MM-DD)',
    ilr_approved_date: ' ILR Approved Date, if applicable (YYYY-MM-DD)',
    absences: ' List of UK Absences (Travel History)',
  })

  doc.contents = contentMap
  return doc.toString()
}

/**
 * Parses raw YAML text into a JS object and enforces schema validation.
 *
 * @param {string} yamlString - Raw YAML string.
 * @param {Object} [options={}] - Validation options (e.g. { strict: true }).
 * @returns {Object} Parsed and validated JS object.
 */
export function parseYAML(yamlString, options = { strict: true }) {
  if (!yamlString || typeof yamlString !== 'string') {
    throw new Error('Invalid YAML input: content must be a non-empty string.')
  }
  let parsed
  try {
    parsed = parse(yamlString)
  } catch (e) {
    throw new Error('Failed to parse YAML file: ' + e.message)
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Parsed YAML content is empty or invalid.')
  }

  const validation = validateBackupData(parsed)
  if (options.strict !== false && !validation.isValid) {
    throw new Error('Validation error in import payload:\n- ' + validation.errors.join('\n- '))
  }

  return validation.sanitized || parsed
}

/**
 * Imports a full YAML backup, parsing once and dispatching to both stores.
 *
 * @param {string} yamlString - Raw YAML string.
 * @param {Object} absentsStore - Pinia absents store instance.
 * @param {Object} documentsStore - Pinia documents store instance.
 * @param {Object} [options={}] - Optional import options (`{ persist: boolean }`).
 * @returns {{ absenceCount: number, docsImported: boolean }} Import result summary.
 */
export function importBackup(yamlString, absentsStore, documentsStore, options = {}) {
  const parsed = parseYAML(yamlString)

  const absenceResult = absentsStore.importYAML(parsed)
  const docsImported = documentsStore.importData(parsed, { persist: options.persist !== false })

  return {
    absenceCount: absenceResult.count,
    docsImported: !!docsImported,
  }
}
