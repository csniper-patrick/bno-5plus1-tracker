/**
 * Pure Absence domain helpers — zero Pinia and zero IndexedDB imports.
 *
 * Centralizes auto-arrival record identification, chronological sorting,
 * stop normalization, and companion-profile share eligibility checks.
 */

import { getTodayUTCDateStr } from './date.js'

export const AUTO_ARRIVAL_ID = 'auto_uk_arrival_record'

/**
 * Returns true if an absence record is the auto-managed initial UK arrival entry.
 *
 * @param {Object|null|undefined} item
 * @returns {boolean}
 */
export function isAutoArrivalRecord(item) {
  return Boolean(item && (item.isAutoArrival || item.id === AUTO_ARRIVAL_ID))
}

/**
 * Chronological comparator for absence records (startDate asc, then endDate asc).
 *
 * @param {Object|null|undefined} a
 * @param {Object|null|undefined} b
 * @returns {number}
 */
export function compareAbsences(a, b) {
  const startA = (a && a.startDate) || ''
  const startB = (b && b.startDate) || ''
  if (startA !== startB) return startA < startB ? -1 : 1
  const endA = (a && a.endDate) || ''
  const endB = (b && b.endDate) || ''
  return endA < endB ? -1 : endA > endB ? 1 : 0
}

/**
 * Normalizes an absence record's stops array, synthesizing a 2-stop fallback
 * from startDate/endDate/dest when stops are absent or shorter than 2 entries.
 *
 * @param {Object|null|undefined} record
 * @returns {Array<{ date: string, dest: string }>}
 */
export function normalizeAbsenceStops(record) {
  if (!record || typeof record !== 'object') return []
  if (Array.isArray(record.stops) && record.stops.length >= 2) {
    return record.stops.map((s) => ({ date: (s && s.date) || '', dest: (s && s.dest) || '' }))
  }
  return [
    { date: record.startDate || '', dest: record.dest || '' },
    { date: record.endDate || '', dest: '' },
  ]
}

/**
 * Returns the i18n key and interpolation params explaining why a profile cannot receive
 * a shared absence record, or null when eligible.
 *
 * @param {Object|null|undefined} profilePayload
 * @param {Object|null|undefined} record
 * @returns {{ key: string, params: Object } | null}
 */
export function getProfileShareDisabledReasonKey(profilePayload, record) {
  if (!record) return null
  const visaStartDate = (profilePayload && profilePayload.visaStartDate) || ''
  const ukArrivalDate = (profilePayload && profilePayload.ukArrivalDate) || ''
  if (!visaStartDate) {
    return { key: 'absence.share_disabled_no_visa_start', params: {} }
  }
  if (record.startDate && record.startDate < visaStartDate) {
    return { key: 'absence.share_disabled_start_before_visa', params: { date: visaStartDate } }
  }
  if (ukArrivalDate && record.startDate && record.startDate < ukArrivalDate) {
    return { key: 'absence.share_disabled_start_before_arrival', params: { date: ukArrivalDate } }
  }
  return null
}

/**
 * Checks whether a target profile payload is eligible to receive a shared absence record.
 * Requires a configured visaStartDate and record.startDate >= max(visaStartDate, ukArrivalDate).
 *
 * @param {Object|null|undefined} profilePayload
 * @param {Object|null|undefined} record
 * @returns {boolean}
 */
export function isProfileShareableForAbsence(profilePayload, record) {
  if (!profilePayload || !record || !record.startDate) return false
  return getProfileShareDisabledReasonKey(profilePayload, record) === null
}

/**
 * Returns true if an absence record ends strictly after today (UTC).
 *
 * @param {Object|null|undefined} item
 * @param {string} [todayStr]
 * @returns {boolean}
 */
export function isFutureAbsence(item, todayStr = getTodayUTCDateStr()) {
  if (!item || !item.endDate) return false
  return item.endDate > todayStr
}

/**
 * Returns true if an absence record spans today (UTC, inclusive of departure and return).
 *
 * @param {Object|null|undefined} item
 * @param {string} [todayStr]
 * @returns {boolean}
 */
export function isOngoingAbsence(item, todayStr = getTodayUTCDateStr()) {
  if (!item || !item.startDate || !item.endDate) return false
  return item.startDate <= todayStr && item.endDate >= todayStr
}
