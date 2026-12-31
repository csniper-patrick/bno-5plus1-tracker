import { toValidUTCDateStr } from '../utils/date.js'
import { isSafeZipRelativePath, isSafeFileName, isSafeFolderSegment } from '../utils/vault.js'
import { MAX_FILE_SIZE } from './fileStorageService.js'
import {
  ENGLISH_LEVELS,
  ENGLISH_QUALIFICATION_TYPES,
  LEGACY_ENGLISH_TYPE_MAP,
  QUALIFICATION_STATUSES,
} from '../constants/english.js'

/**
 * Service for schema validation and data enforcement for imported backup files (YAML / JSON / ZIP).
 */

const ALLOWED_HOUSING_STATUSES = ['rented', 'owned', 'with_family', 'other']
const ALLOWED_NIN_STATUSES = ['not_applied', 'applied', 'received']
const ALLOWED_ENGLISH_TYPES = [
  ...ENGLISH_QUALIFICATION_TYPES,
  ...Object.keys(LEGACY_ENGLISH_TYPE_MAP),
]
const ALLOWED_IMPORTANCE = ['essential', 'recommended', 'supporting']
const ALLOWED_CHECKLIST_STATUSES = ['pending', 'collected', 'verified', 'not_applicable']

/**
 * Helper to check if a string is a valid strict ISO YYYY-MM-DD date (4-digit year 1000–9999).
 *
 * @param {string} dateStr
 * @returns {boolean}
 */
export function isValidDateStr(dateStr) {
  return toValidUTCDateStr(dateStr) !== ''
}

/**
 * Validates top-level and nested structure of imported backup object.
 *
 * @param {Object} data - Raw parsed backup payload.
 * @returns {{ isValid: boolean, errors: string[], warnings: string[], sanitized: Object }}
 */
export function validateBackupData(data) {
  const errors = []
  const warnings = []

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      isValid: false,
      errors: ['Import data must be a valid JSON/YAML object.'],
      warnings: [],
      sanitized: null,
    }
  }

  const sanitized = { ...data }

  // 1. Validate Top-Level Key Dates
  const visaStartDate = data.visa_start_date || data.visaStartDate || ''
  if (visaStartDate && !isValidDateStr(visaStartDate)) {
    errors.push(`Invalid "visa_start_date": "${visaStartDate}". Expected format YYYY-MM-DD.`)
  }

  const visaExpiryDate = data.visa_expiry_date || data.visaExpiryDate || ''
  if (visaExpiryDate && !isValidDateStr(visaExpiryDate)) {
    errors.push(`Invalid "visa_expiry_date": "${visaExpiryDate}". Expected format YYYY-MM-DD.`)
  }

  const ukArrivalDate = data.uk_arrival_date || data.ukArrivalDate || ''
  if (ukArrivalDate && !isValidDateStr(ukArrivalDate)) {
    errors.push(`Invalid "uk_arrival_date": "${ukArrivalDate}". Expected format YYYY-MM-DD.`)
  }

  const ilrApprovedDate = data.ilr_approved_date || data.ilrApprovedDate || ''
  if (ilrApprovedDate && !isValidDateStr(ilrApprovedDate)) {
    errors.push(`Invalid "ilr_approved_date": "${ilrApprovedDate}". Expected format YYYY-MM-DD.`)
  }

  // 2. Validate Absences Records
  const rawAbsences = Array.isArray(data.absences)
    ? data.absences
    : Array.isArray(data.records)
      ? data.records
      : null

  if (rawAbsences) {
    rawAbsences.forEach((rec, idx) => {
      if (!rec || typeof rec !== 'object') {
        errors.push(`absences[${idx}]: Record must be an object.`)
        return
      }

      if (rec.id !== undefined && rec.id !== null) {
        if (typeof rec.id !== 'string' && typeof rec.id !== 'number') {
          errors.push(`absences[${idx}]: Invalid "id". Expected string or number.`)
        } else if (String(rec.id).trim() === '') {
          errors.push(`absences[${idx}]: "id" cannot be empty.`)
        }
      }

      const sDate = rec.startDate || rec.start_date || ''
      const eDate = rec.endDate || rec.end_date || ''

      if (!sDate) {
        errors.push(`absences[${idx}]: Missing required "startDate".`)
      } else if (!isValidDateStr(sDate)) {
        errors.push(
          `absences[${idx}]: Invalid "startDate" ("${sDate}"). Expected format YYYY-MM-DD.`,
        )
      }

      if (!eDate) {
        errors.push(`absences[${idx}]: Missing required "endDate".`)
      } else if (!isValidDateStr(eDate)) {
        errors.push(`absences[${idx}]: Invalid "endDate" ("${eDate}"). Expected format YYYY-MM-DD.`)
      }

      if (sDate && eDate && isValidDateStr(sDate) && isValidDateStr(eDate)) {
        if (toValidUTCDateStr(eDate) < toValidUTCDateStr(sDate)) {
          errors.push(
            `absences[${idx}]: "endDate" (${eDate}) cannot be earlier than "startDate" (${sDate}).`,
          )
        }
      }

      if (rec.stops && Array.isArray(rec.stops)) {
        rec.stops.forEach((stop, stopIdx) => {
          if (!stop || typeof stop !== 'object') {
            errors.push(`absences[${idx}].stops[${stopIdx}]: Stop record must be an object.`)
            return
          }
          if (stop.date && !isValidDateStr(stop.date)) {
            errors.push(
              `absences[${idx}].stops[${stopIdx}]: Invalid stop date ("${stop.date}"). Expected format YYYY-MM-DD.`,
            )
          }
        })
      }
    })
  }

  // 3. Validate Documents & Qualifications Tracker State
  const docObj = data.documents && typeof data.documents === 'object' ? data.documents : data

  if (docObj.lifeInUk && typeof docObj.lifeInUk === 'object') {
    const { status, testDate } = docObj.lifeInUk
    if (status && !QUALIFICATION_STATUSES.includes(status)) {
      warnings.push(`documents.lifeInUk: Unknown status "${status}". Resetting to default.`)
    }
    if (testDate && !isValidDateStr(testDate)) {
      errors.push(
        `documents.lifeInUk: Invalid "testDate" ("${testDate}"). Expected format YYYY-MM-DD.`,
      )
    }
  }

  if (docObj.englishTest && typeof docObj.englishTest === 'object') {
    const { type, level, status, testDate } = docObj.englishTest
    if (type && !ALLOWED_ENGLISH_TYPES.includes(type)) {
      warnings.push(`documents.englishTest: Unknown type "${type}". Resetting to default.`)
    }
    if (level && !ENGLISH_LEVELS.includes(level)) {
      warnings.push(`documents.englishTest: Unknown level "${level}". Resetting to default.`)
    }
    if (status && !QUALIFICATION_STATUSES.includes(status)) {
      warnings.push(`documents.englishTest: Unknown status "${status}". Resetting to default.`)
    }
    if (testDate && !isValidDateStr(testDate)) {
      errors.push(
        `documents.englishTest: Invalid "testDate" ("${testDate}"). Expected format YYYY-MM-DD.`,
      )
    }
  }

  if (docObj.nationalInsurance && typeof docObj.nationalInsurance === 'object') {
    const { status } = docObj.nationalInsurance
    if (status && !ALLOWED_NIN_STATUSES.includes(status)) {
      warnings.push(
        `documents.nationalInsurance: Unknown status "${status}". Resetting to default.`,
      )
    }
  }

  const rawAddresses = Array.isArray(docObj.addressHistory)
    ? docObj.addressHistory
    : Array.isArray(docObj.addresses)
      ? docObj.addresses
      : null

  if (rawAddresses) {
    rawAddresses.forEach((addr, idx) => {
      if (!addr || typeof addr !== 'object') {
        errors.push(`addressHistory[${idx}]: Address record must be an object.`)
        return
      }

      const sDate = addr.startDate || addr.start_date || ''
      const eDate = addr.endDate || addr.end_date || ''

      if (!sDate) {
        errors.push(`addressHistory[${idx}]: Missing required "startDate".`)
      } else if (!isValidDateStr(sDate)) {
        errors.push(
          `addressHistory[${idx}]: Invalid "startDate" ("${sDate}"). Expected format YYYY-MM-DD.`,
        )
      }

      if (eDate && !isValidDateStr(eDate)) {
        errors.push(
          `addressHistory[${idx}]: Invalid "endDate" ("${eDate}"). Expected format YYYY-MM-DD.`,
        )
      }

      if (sDate && eDate && isValidDateStr(sDate) && isValidDateStr(eDate)) {
        if (toValidUTCDateStr(eDate) < toValidUTCDateStr(sDate)) {
          errors.push(
            `addressHistory[${idx}]: "endDate" (${eDate}) cannot be earlier than "startDate" (${sDate}).`,
          )
        }
      }

      if (addr.housingStatus && !ALLOWED_HOUSING_STATUSES.includes(addr.housingStatus)) {
        warnings.push(
          `addressHistory[${idx}]: Unknown housingStatus "${addr.housingStatus}". Defaulting to "other".`,
        )
      }
    })
  }

  if (docObj.residenceChecklist && typeof docObj.residenceChecklist === 'object') {
    Object.keys(docObj.residenceChecklist).forEach((year) => {
      const yearNum = Number(year)
      if (isNaN(yearNum) || yearNum < 1 || yearNum > 5) {
        warnings.push(`residenceChecklist: Year key "${year}" is outside standard 1-5 range.`)
      }
      const items = docObj.residenceChecklist[year]
      if (Array.isArray(items)) {
        items.forEach((item, itemIdx) => {
          if (!item || typeof item !== 'object') return
          if (item.importance && !ALLOWED_IMPORTANCE.includes(item.importance)) {
            warnings.push(
              `residenceChecklist[${year}][${itemIdx}]: Unknown importance "${item.importance}".`,
            )
          }
          if (item.status && !ALLOWED_CHECKLIST_STATUSES.includes(item.status)) {
            warnings.push(
              `residenceChecklist[${year}][${itemIdx}]: Unknown status "${item.status}". Defaulting to "pending".`,
            )
          }
        })
      }
    })
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    sanitized,
  }
}

/**
 * Validates ZIP files-manifest array structure.
 *
 * @param {Array} manifest
 * @returns {{ isValid: boolean, errors: string[] }}
 */
export function validateZipManifest(manifest) {
  const errors = []
  if (!Array.isArray(manifest)) {
    return { isValid: false, errors: ['Manifest content must be an array of file entries.'] }
  }

  manifest.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      errors.push(`manifest[${idx}]: File entry must be an object.`)
      return
    }
    if (!entry.name || typeof entry.name !== 'string') {
      errors.push(`manifest[${idx}]: Missing required string "name".`)
    } else if (!isSafeFileName(entry.name)) {
      errors.push(`manifest[${idx}]: Unsafe path characters in "name".`)
    }
    if (entry.folderId !== undefined && entry.folderId !== null) {
      if (!isSafeFolderSegment(entry.folderId)) {
        errors.push(`manifest[${idx}]: Invalid or unsafe "folderId".`)
      }
    }
    if (entry.zipPath !== undefined && entry.zipPath !== null) {
      if (!isSafeZipRelativePath(entry.zipPath)) {
        errors.push(`manifest[${idx}]: Unsafe "zipPath" ("${entry.zipPath}").`)
      }
    }
    if (entry.size !== undefined && entry.size !== null) {
      if (typeof entry.size !== 'number' || !Number.isFinite(entry.size)) {
        errors.push(`manifest[${idx}]: Invalid non-finite file "size".`)
      } else if (entry.size < 0) {
        errors.push(`manifest[${idx}]: Invalid negative file "size".`)
      } else if (entry.size > MAX_FILE_SIZE) {
        errors.push(`manifest[${idx}]: File "size" exceeds maximum limit (${MAX_FILE_SIZE}).`)
      }
    }
    if (
      entry.linkedAddressId !== undefined &&
      entry.linkedAddressId !== null &&
      typeof entry.linkedAddressId !== 'string'
    ) {
      errors.push(`manifest[${idx}]: Invalid "linkedAddressId". Expected string or null.`)
    }
  })

  return {
    isValid: errors.length === 0,
    errors,
  }
}
