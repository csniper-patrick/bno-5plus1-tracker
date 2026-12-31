import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { setActivePinia, createPinia } from 'pinia'
import {
  parseDateUTC,
  formatDateUTC,
  normalizeDate,
  getOneDayBefore,
  calculateDays,
  getMaxSegmentTreeReturnDate,
  formatDisplayDate,
  getCountdownParts,
  formatCountdown,
} from '../src/utils/date.js'
import { AbsenceSegmentTree } from '../src/utils/segmentTree.js'
import { generateId } from '../src/utils/id.js'
import { formatNin } from '../src/utils/format.js'
import { exportAbsencesBackup, exportFullBackup, parseYAML } from '../src/services/backupService.js'
import { useAbsentsStore } from '../src/stores/absents.js'
import { useDocumentsStore } from '../src/stores/documents.js'
import * as dbService from '../src/services/dbService.js'

describe('Date Utilities', () => {
  it('should parse YYYY-MM-DD correctly in UTC', () => {
    const d = parseDateUTC('2024-01-15')
    assert.notStrictEqual(d, null)
    assert.strictEqual(d.getUTCFullYear(), 2024)
    assert.strictEqual(d.getUTCMonth(), 0)
    assert.strictEqual(d.getUTCDate(), 15)
  })

  it('should format Date objects to YYYY-MM-DD', () => {
    const d = new Date(Date.UTC(2024, 5, 20))
    assert.strictEqual(formatDateUTC(d), '2024-06-20')
  })

  it('should normalize various date inputs', () => {
    assert.strictEqual(normalizeDate('2024-03-05T12:00:00Z'), '2024-03-05')
    assert.strictEqual(normalizeDate(new Date(Date.UTC(2025, 0, 1))), '2025-01-01')
    assert.strictEqual(normalizeDate(null), '')
  })

  it('should get 1 day before a given YYYY-MM-DD date', () => {
    assert.strictEqual(getOneDayBefore('2024-01-01'), '2023-12-31')
  })

  it('should calculate full days absent (excluding departure & arrival days)', () => {
    // 2024-01-10 to 2024-01-15: departure 10th, return 15th -> full days spent abroad are 11, 12, 13, 14 (4 days)
    assert.strictEqual(calculateDays('2024-01-10', '2024-01-15'), 4)
    assert.strictEqual(calculateDays('2024-01-10', '2024-01-11'), 0)
    assert.strictEqual(calculateDays('2024-01-10', '2024-01-10'), 0)
  })

  it('should compute power-of-2 max segment tree return date', () => {
    assert.strictEqual(getMaxSegmentTreeReturnDate('2022-04-15'), '2044-09-18')
  })

  it('should format display date string', () => {
    assert.strictEqual(formatDisplayDate('2024-01-15'), '15 Jan 2024')
  })

  it('should calculate getCountdownParts correctly', () => {
    // Past target date -> null
    assert.strictEqual(getCountdownParts('2024-01-01', '2026-08-09'), null)
    // Same day -> null
    assert.strictEqual(getCountdownParts('2026-08-09', '2026-08-09'), null)
    // Future date (years, months, days)
    assert.deepStrictEqual(getCountdownParts('2028-10-15', '2026-08-09'), {
      years: 2,
      months: 2,
      days: 6,
    })
    // Future date (months only)
    assert.deepStrictEqual(getCountdownParts('2026-11-20', '2026-08-09'), {
      years: 0,
      months: 3,
      days: 11,
    })
    // Future date (days only)
    assert.deepStrictEqual(getCountdownParts('2026-08-15', '2026-08-09'), {
      years: 0,
      months: 0,
      days: 6,
    })
  })

  it('should formatCountdown showing only the most significant unit', () => {
    const fromDate = '2026-08-09'

    // Past / today -> empty string
    assert.strictEqual(formatCountdown('2024-01-01', 'en-GB', fromDate), '')
    assert.strictEqual(formatCountdown('2026-08-09', 'en-GB', fromDate), '')

    // Years > 0 (English)
    assert.strictEqual(formatCountdown('2028-10-15', 'en-GB', fromDate), '2 yrs to go')
    assert.strictEqual(formatCountdown('2027-08-09', 'en-GB', fromDate), '1 yr to go')

    // Years === 0, Months > 0 (English)
    assert.strictEqual(formatCountdown('2026-11-20', 'en-GB', fromDate), '3 mos to go')
    assert.strictEqual(formatCountdown('2026-09-15', 'en-GB', fromDate), '1 mo to go')

    // Years === 0, Months === 0, Days > 0 (English)
    assert.strictEqual(formatCountdown('2026-08-15', 'en-GB', fromDate), '6 days to go')
    assert.strictEqual(formatCountdown('2026-08-10', 'en-GB', fromDate), '1 day to go')

    // Traditional Chinese (zh-HK)
    assert.strictEqual(formatCountdown('2028-10-15', 'zh-HK', fromDate), '剩餘 2 年')
    assert.strictEqual(formatCountdown('2026-11-20', 'zh-HK', fromDate), '剩餘 3 個月')
    assert.strictEqual(formatCountdown('2026-08-15', 'zh-HK', fromDate), '剩餘 6 日')
  })
})

describe('AbsenceSegmentTree', () => {
  it('should correctly build from an array of intervals and a target val', () => {
    const intervals = [{ startIdx: 1, endIdx: 2 }, [4, 4], { start: 6, end: 6 }]
    const tree = new AbsenceSegmentTree(7)
    tree.build(intervals, 1)

    assert.strictEqual(tree.query(0, 6), 4)
    assert.strictEqual(tree.query(1, 2), 2)
    assert.strictEqual(tree.query(3, 3), 0)
    assert.strictEqual(tree.query(4, 6), 2)
  })

  it('should correctly build and query range sums from 1D array fallback', () => {
    const arr = new Uint8Array([0, 1, 1, 0, 1, 0, 1]) // 7 days
    const tree = new AbsenceSegmentTree(7)
    tree.build(arr)

    assert.strictEqual(tree.query(0, 6), 4)
    assert.strictEqual(tree.query(1, 2), 2)
    assert.strictEqual(tree.query(3, 3), 0)
    assert.strictEqual(tree.query(4, 6), 2)
  })

  it('should support point updates via updateRange', () => {
    const arr = new Uint8Array([0, 0, 0, 0, 0])
    const tree = new AbsenceSegmentTree(5)
    tree.build(arr)

    assert.strictEqual(tree.query(0, 4), 0)

    tree.updateRange(2, 2, 1)
    assert.strictEqual(tree.query(0, 4), 1)
    assert.strictEqual(tree.query(1, 3), 1)

    tree.updateRange(2, 2, -1)
    assert.strictEqual(tree.query(0, 4), 0)
  })

  it('should calculate direct leaf node indices via canonical power-of-2 addressing', () => {
    const arr = new Uint8Array([0, 1, 1, 0, 1, 0, 1]) // 7 days (cap rounds to 8)
    const tree = new AbsenceSegmentTree(7)
    tree.build(arr)

    assert.strictEqual(tree.cap, 8)
    assert.strictEqual(tree._getLeafNode(0), 8) // leaf 0 at node 8 (cap + 0)
    assert.strictEqual(tree._getLeafNode(6), 14) // leaf 6 at node 14 (cap + 6)
    assert.strictEqual(tree._getLeafNode(8), -1) // targetIdx out of bounds
    assert.strictEqual(tree._getLeafNode(-1), -1) // negative index
  })

  it('should support O(1) point queries via queryPoint', () => {
    const arr = new Uint8Array([0, 1, 1, 0, 1, 0, 1]) // 7 days
    const tree = new AbsenceSegmentTree(7)
    tree.build(arr)

    assert.strictEqual(tree.queryPoint(0), 0)
    assert.strictEqual(tree.queryPoint(1), 1)
    assert.strictEqual(tree.queryPoint(2), 1)
    assert.strictEqual(tree.queryPoint(3), 0)
    assert.strictEqual(tree.queryPoint(4), 1)
    assert.strictEqual(tree.queryPoint(5), 0)
    assert.strictEqual(tree.queryPoint(-1), 0)
    assert.strictEqual(tree.queryPoint(7), 0)
  })

  it('should retrieve the whole input array using queryPoint', () => {
    const originalArr = new Uint8Array([0, 1, 1, 0, 1, 0, 1, 1, 0, 0, 1])
    const tree = new AbsenceSegmentTree(originalArr.length)
    tree.build(originalArr)

    const retrievedArr = new Uint8Array(originalArr.length)
    for (let i = 0; i < originalArr.length; i++) {
      retrievedArr[i] = tree.queryPoint(i)
    }

    assert.deepStrictEqual(retrievedArr, originalArr)
  })

  it('should initialize to zero and support range-by-range updates with overlapping intervals', () => {
    const tree = new AbsenceSegmentTree(10)
    assert.strictEqual(tree.query(0, 9), 0)

    // Add interval [1, 3]
    tree.updateRange(1, 3, 1)
    assert.strictEqual(tree.query(0, 9), 3)
    assert.strictEqual(tree.queryPoint(1), 1)
    assert.strictEqual(tree.queryPoint(3), 1)
    assert.strictEqual(tree.queryPoint(0), 0)
    assert.strictEqual(tree.queryPoint(4), 0)

    // Add overlapping interval [2, 5]
    tree.updateRange(2, 5, 1)
    assert.strictEqual(tree.query(0, 9), 5) // days 1, 2, 3, 4, 5 covered

    // Remove interval [1, 3]
    tree.updateRange(1, 3, -1)
    assert.strictEqual(tree.query(0, 9), 4) // days 2, 3, 4, 5 covered
    assert.strictEqual(tree.queryPoint(1), 0)
    assert.strictEqual(tree.queryPoint(2), 1)

    // Remove interval [2, 5]
    tree.updateRange(2, 5, -1)
    assert.strictEqual(tree.query(0, 9), 0)
  })
})

describe('ID Utility', () => {
  it('should generate valid string IDs with prefix', () => {
    const id1 = generateId('addr')
    assert.ok(id1.startsWith('addr_'))
    const id2 = generateId()
    assert.ok(id2.length > 0)
  })
})

describe('Backup Service', () => {
  it('should export and parse YAML backup data correctly', () => {
    const fakeAbsentsStore = {
      absences: [
        { id: 'custom_abs_123', startDate: '2023-05-10', endDate: '2023-05-20', dest: 'Japan' },
        {
          id: 'auto_uk_arrival_record',
          isAutoArrival: true,
          startDate: '2022-01-01',
          endDate: '2022-01-10',
        },
      ],
      visaStartDate: '2022-01-01',
      ukArrivalDate: '2022-01-10',
      ilrApprovedDate: '',
    }

    const yamlStr = exportAbsencesBackup(fakeAbsentsStore)
    assert.ok(yamlStr.includes('2022-01-01'))
    assert.ok(yamlStr.includes('Japan'))
    assert.ok(yamlStr.includes('custom_abs_123'))
    assert.ok(!yamlStr.includes('auto_uk_arrival_record'))

    const parsed = parseYAML(yamlStr)
    assert.strictEqual(parsed.visa_start_date, '2022-01-01')
    assert.strictEqual(parsed.absences.length, 1)
    assert.strictEqual(parsed.absences[0].id, 'custom_abs_123')
    assert.strictEqual(parsed.absences[0].dest, 'Japan')
  })

  it('should include profile_name in exported YAML backup when profile name is provided', () => {
    const fakeAbsentsStore = {
      absences: [{ id: '1', startDate: '2023-05-10', endDate: '2023-05-20', dest: 'Japan' }],
      visaStartDate: '2022-01-01',
      ukArrivalDate: '2022-01-10',
    }

    const yamlStr = exportAbsencesBackup(fakeAbsentsStore, 'Alice Smith')
    assert.ok(yamlStr.includes('profile_name: Alice Smith'))
    const parsed = parseYAML(yamlStr)
    assert.strictEqual(parsed.profile_name, 'Alice Smith')

    const fakeDocsStore = {
      lifeInUk: { status: 'passed' },
      englishTest: { status: 'passed' },
      nationalInsurance: { status: 'received' },
      residenceChecklist: {},
      addressHistory: [],
    }

    const fullYamlStr = exportFullBackup(fakeAbsentsStore, fakeDocsStore, 'Bob Tan')
    assert.ok(fullYamlStr.includes('profile_name: Bob Tan'))
    const parsedFull = parseYAML(fullYamlStr)
    assert.strictEqual(parsedFull.profile_name, 'Bob Tan')
  })
})

describe('Absents Store Reactivity', () => {
  if (typeof globalThis.localStorage === 'undefined') {
    const storage = new Map()
    globalThis.localStorage = {
      getItem: (k) => storage.get(k) || null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
      clear: () => storage.clear(),
    }
  }

  it('should update ILR and Naturalisation computed properties when absence records change', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2020-01-01')
    store.setUkArrivalDate('2020-01-01')

    assert.strictEqual(store.max12MonthAbsence, 0)
    assert.strictEqual(store.isRuleExceeded, false)
    assert.strictEqual(store.naturalization5YearAbsence, 0)
    assert.strictEqual(store.totalDaysAbsent, 0)

    // Add absence record with 190 days absent (2021-01-01 to 2021-07-11)
    store.addAbsence({
      startDate: '2021-01-01',
      endDate: '2021-07-11',
      dest: 'Long Vacation',
    })

    // Baseline peak was 190 days; window delays so peak within the delayed 5-year qualifying period becomes 180 days
    assert.strictEqual(store.totalDaysAbsent, 190)
    assert.strictEqual(store.ilrQualifyingPeriod.baselineMax12MonthAbsence, 190)
    assert.strictEqual(store.max12MonthAbsence, 180)
    assert.strictEqual(store.isRuleExceeded, true)
    assert.strictEqual(store.ruleStatusColor, 'warning')

    // Naturalisation 5-year window shifts with ILR target date
    assert.strictEqual(store.naturalization5YearAbsence, 0)

    // Remove the absence record
    const record = store.absences.find((a) => !a.isAutoArrival)
    assert.ok(record)
    store.removeAbsence(record.id)

    // Should revert back to 0 days
    assert.strictEqual(store.totalDaysAbsent, 0)
    assert.strictEqual(store.max12MonthAbsence, 0)
    assert.strictEqual(store.isRuleExceeded, false)
    assert.strictEqual(store.naturalization5YearAbsence, 0)

    // Add a new trip (150 days)
    const newRecord = store.addAbsence({
      startDate: '2021-01-01',
      endDate: '2021-06-01',
      dest: 'Trip 1',
    })
    assert.strictEqual(store.totalDaysAbsent, 150)
    assert.strictEqual(store.max12MonthAbsence, 150)
    assert.strictEqual(store.isRuleExceeded, false)

    // Update the absence record to extend trip (200 days)
    store.updateAbsence(newRecord.id, {
      startDate: '2021-01-01',
      endDate: '2021-07-21',
      dest: 'Extended Trip',
    })
    assert.strictEqual(store.totalDaysAbsent, 200)
    assert.strictEqual(store.ilrQualifyingPeriod.baselineMax12MonthAbsence, 200)
    assert.strictEqual(store.max12MonthAbsence, 180)
    assert.strictEqual(store.isRuleExceeded, true)

    // Verify Rule 12 (Fail Loud): updateAbsence throws when ID is missing or not found
    assert.throws(
      () => store.updateAbsence('', { startDate: '2021-01-01', endDate: '2021-07-11' }),
      /updateAbsence called without valid record ID/,
    )
    assert.throws(
      () => store.updateAbsence('non_existent_id', { startDate: '2021-01-01', endDate: '2021-07-11' }),
      /not found for update/,
    )

    // Clear absences
    store.clearAbsences()
    assert.strictEqual(store.totalDaysAbsent, 0)
    assert.strictEqual(store.max12MonthAbsence, 0)

    // Import YAML
    const yamlData = `
visa_start_date: '2020-01-01'
visa_expiry_date: '2022-07-01'
uk_arrival_date: '2020-01-01'
absences:
  - startDate: '2021-03-01'
    endDate: '2021-09-17'
    dest: 'Summer Away'
`
    store.importYAML(yamlData)
    assert.strictEqual(store.visaExpiryDate, '2022-07-01')
    assert.strictEqual(store.totalDaysAbsent, 199)
    assert.strictEqual(store.isRuleExceeded, true)
    assert.strictEqual(store.isVisaExtensionNeeded, true)
  })

  it('should support default vs custom visa expiry dates and visa extension warnings', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2020-01-01')
    // Default visa expiry should be 5 years after visa start (2025-01-01)
    assert.strictEqual(store.effectiveVisaExpiryDate, '2025-01-01')
    assert.strictEqual(store.isVisaExpiryDateSet, false)
    assert.strictEqual(store.isVisaExtensionNeeded, false)

    // Set 30-month visa expiry date (2.5 years)
    store.setVisaExpiryDate('2022-07-01')
    assert.strictEqual(store.effectiveVisaExpiryDate, '2022-07-01')
    assert.strictEqual(store.isVisaExpiryDateSet, true)
    assert.strictEqual(store.isVisaExtensionNeeded, true)

    // Clear visa expiry date -> reverts to default 5 years
    store.setVisaExpiryDate('')
    assert.strictEqual(store.effectiveVisaExpiryDate, '2025-01-01')
    assert.strictEqual(store.isVisaExtensionNeeded, false)
  })

  it('should correctly evaluate isVisaExpired and warning condition when ILR approved date is not set', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    // Set visa start date in past with custom visa expiry date in the past
    store.setVisaStartDate('2020-01-01')
    store.setVisaExpiryDate('2022-01-01')

    assert.strictEqual(store.isVisaExpired, true)
    assert.strictEqual(store.isIlrApprovedDateSet, false)

    // When ILR approved date is set, isIlrApprovedDateSet is true
    store.setIlrApprovedDate('2021-12-15')
    assert.strictEqual(store.isIlrApprovedDateSet, true)
    assert.strictEqual(store.isVisaExpired, true)
  })

  it('should shift ILR qualifying period and chain Naturalisation when rolling 180-day rule is violated', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2020-01-01')
    store.setUkArrivalDate('2020-01-01')

    // Baseline window: 2020-01-01 to 2025-01-01
    assert.strictEqual(store.settlementTargetDate, '2025-01-01')
    assert.strictEqual(store.isIlrWindowShifted, false)

    // Add absence trip of 190 days (2021-01-01 to 2021-07-11)
    store.addAbsence({
      startDate: '2021-01-01',
      endDate: '2021-07-11',
      dest: 'Over 180 Days Abroad',
    })

    // ILR window should shift to earliest compliant 5-year window
    assert.strictEqual(store.isIlrWindowShifted, true)
    assert.strictEqual(store.ruleStatusColor, 'warning')
    assert.ok(store.settlementTargetDate > '2025-01-01')

    // Naturalisation baseline target should be 1 year after the shifted ILR target date
    const natPeriod = store.naturalizationQualifyingPeriod
    assert.ok(natPeriod)
    assert.strictEqual(
      natPeriod.baselineTargetDate,
      store.naturalizationQualifyingPeriod.targetDate,
    )
    assert.ok(natPeriod.targetDate > '2026-01-01')
  })

  it('should accurately calculate multi-trip rolling 12-month absences and trigger window delay when limit is exceeded', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2022-01-01')
    store.setUkArrivalDate('2022-01-01')

    // Add 3 separate trips in 2022 total 180 days (60 days each)
    store.addAbsence({ startDate: '2022-02-01', endDate: '2022-04-03', dest: 'Trip A' }) // 60 days
    store.addAbsence({ startDate: '2022-05-01', endDate: '2022-07-01', dest: 'Trip B' }) // 60 days
    store.addAbsence({ startDate: '2022-08-01', endDate: '2022-10-01', dest: 'Trip C' }) // 60 days

    assert.strictEqual(store.max12MonthAbsence, 180)
    assert.strictEqual(store.isRuleExceeded, false)
    assert.strictEqual(store.isIlrWindowShifted, false)

    // Add 4th trip adding 1 more day (181 days total in 12 months)
    const trip4 = store.addAbsence({
      startDate: '2022-11-01',
      endDate: '2022-11-03',
      dest: 'Trip D',
    }) // 1 day
    assert.strictEqual(store.ilrQualifyingPeriod.baselineMax12MonthAbsence, 181)
    assert.strictEqual(store.isRuleExceeded, true)
    assert.strictEqual(store.isIlrWindowShifted, true)

    // Remove trip 4 -> should return to baseline unshifted window
    store.removeAbsence(trip4.id)
    assert.strictEqual(store.max12MonthAbsence, 180)
    assert.strictEqual(store.isRuleExceeded, false)
    assert.strictEqual(store.isIlrWindowShifted, false)
  })

  it('should verify physical presence and 450-day / 90-day rules for Naturalisation', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2024-01-01')
    store.setUkArrivalDate('2024-01-01')

    // Baseline Naturalisation Target: 2030-01-01 (window: 2025-01-01 to 2030-01-01)
    assert.strictEqual(store.naturalizationTargetDate, '2030-01-01')

    // Add a trip where applicant is abroad on naturalisation start date (2025-01-01)
    store.addAbsence({ startDate: '2024-12-25', endDate: '2025-01-05', dest: 'New Year Abroad' })

    // Window must shift forward because of start date physical presence requirement
    assert.strictEqual(store.isNaturalizationWindowShifted, true)
    assert.ok(store.naturalizationWindowStartDate > '2025-01-01')

    // Set explicit ILR approved date in future
    store.setIlrApprovedDate('2029-06-01')
    // Naturalisation window start should now be 4 years after ILR approved date (2025-06-01 to 2030-06-01)
    assert.strictEqual(store.naturalizationWindowStartDate, '2025-06-01')
    assert.strictEqual(store.naturalizationTargetDate, '2030-06-01')
  })

  it('should enforce today as the inclusive lower bound for earliest citizenship application date', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    const now = new Date()
    const todayUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

    const expectedWindowStart = new Date(todayUTC)
    expectedWindowStart.setUTCFullYear(expectedWindowStart.getUTCFullYear() - 5)
    let expectedWindowTarget = new Date(expectedWindowStart)
    expectedWindowTarget.setUTCFullYear(expectedWindowTarget.getUTCFullYear() + 5)
    while (expectedWindowTarget < todayUTC) {
      expectedWindowStart.setUTCDate(expectedWindowStart.getUTCDate() + 1)
      expectedWindowTarget = new Date(expectedWindowStart)
      expectedWindowTarget.setUTCFullYear(expectedWindowTarget.getUTCFullYear() + 5)
    }
    const expectedWindowStartStr = formatDateUTC(expectedWindowStart)
    const expectedWindowTargetStr = formatDateUTC(expectedWindowTarget)

    // Set visa start date far in the past so baseline ILR + 1 year precedes today
    store.setVisaStartDate('2020-01-01')
    store.setUkArrivalDate('2020-01-01')

    // Naturalisation target date must be bounded by today (or leap-adjusted today)
    assert.strictEqual(store.naturalizationTargetDate, expectedWindowTargetStr)
    assert.strictEqual(store.naturalizationWindowStartDate, expectedWindowStartStr)
    assert.strictEqual(store.isNaturalizationWindowShifted, false)

    // If applicant was absent 5 years prior to today, the date shifts past today
    const tripStartObj = new Date(expectedWindowStart)
    tripStartObj.setUTCDate(tripStartObj.getUTCDate() - 1)
    const tripEndObj = new Date(expectedWindowStart)
    tripEndObj.setUTCDate(tripEndObj.getUTCDate() + 2)

    store.addAbsence({
      startDate: formatDateUTC(tripStartObj),
      endDate: formatDateUTC(tripEndObj),
      dest: 'Trip Overlapping Window Start',
    })

    assert.strictEqual(store.isNaturalizationWindowShifted, true)
    assert.ok(store.naturalizationTargetDate > expectedWindowTargetStr)

    // With explicit ILR approved date in the past, target date is also bounded by today
    store.clearAbsences()
    store.setVisaStartDate('2020-01-01')
    store.setIlrApprovedDate('2021-06-01')
    assert.strictEqual(store.naturalizationTargetDate, expectedWindowTargetStr)
    assert.strictEqual(store.isNaturalizationDateToday, true)
  })

  it('should color only violated conditions amber when delayed and keep non-violated conditions green', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    // Setup future-anchored baseline window: 2025-01-01 to 2030-01-01
    store.setVisaStartDate('2024-01-01')
    store.setUkArrivalDate('2024-01-01')

    // Case 1: Initial compliant future window
    assert.strictEqual(store.naturalizationTargetDate, '2030-01-01')
    assert.strictEqual(store.isNaturalizationWindowShifted, false)
    assert.strictEqual(store.isAbsentOnBaselineStart, false)
    assert.strictEqual(store.naturalizationBaselineWindowStartDate, '2025-01-01')
    assert.strictEqual(store.naturalizationBaselineTargetDate, '2030-01-01')
    assert.strictEqual(store.naturalization5YearRuleColor, 'success')
    assert.strictEqual(store.naturalizationFinal12MoRuleColor, 'success')
    assert.strictEqual(store.isNaturalizationDateToday, false)

    // Case 2: Only physical presence violated on start date (2025-01-01)
    // 5-year absence is 5 days, 12-month is 0 days
    store.addAbsence({ startDate: '2024-12-30', endDate: '2025-01-06', dest: 'Start Trip' }) // 5 full days (Dec 31 to Jan 5)
    assert.strictEqual(store.isNaturalizationWindowShifted, true)
    assert.strictEqual(store.isAbsentOnBaselineStart, true)
    assert.strictEqual(store.naturalizationBaselineWindowStartDate, '2025-01-01')
    assert.strictEqual(store.naturalizationBaselineTargetDate, '2030-01-01')
    assert.strictEqual(store.isNaturalization5YearLimitViolated, false)
    assert.strictEqual(store.isNaturalizationFinal12MoLimitViolated, false)
    // Both rule cards stay green because neither 450-day nor 90-day was violated
    assert.strictEqual(store.naturalization5YearRuleColor, 'success')
    assert.strictEqual(store.naturalizationFinal12MoRuleColor, 'success')

    // Case 3: Only final 12-month limit violated (> 90 days)
    store.clearAbsences()
    store.setVisaStartDate('2024-01-01')
    store.setUkArrivalDate('2024-01-01')
    // Add trip in final 12 months (2029-02-01 to 2029-05-10: 97 full days)
    store.addAbsence({ startDate: '2029-02-01', endDate: '2029-05-10', dest: 'Spring Away' })
    assert.strictEqual(store.isNaturalizationWindowShifted, true)
    assert.strictEqual(store.isNaturalizationFinal12MoLimitViolated, true)
    assert.strictEqual(store.isNaturalization5YearLimitViolated, false)
    // Final 12-month is warning (amber), 5-year stays green
    assert.strictEqual(store.naturalizationFinal12MoRuleColor, 'warning')
    assert.strictEqual(store.naturalization5YearRuleColor, 'success')

    // Case 4: Only 5-year limit violated (> 450 days) with final 12-month within 90 days
    store.clearAbsences()
    store.setVisaStartDate('2024-01-01')
    store.setUkArrivalDate('2024-01-01')
    // Add trips totaling 460 days in years 2-4 (outside final 12 months)
    store.addAbsence({ startDate: '2026-01-01', endDate: '2026-06-05', dest: 'Trip A' }) // 154 days
    store.addAbsence({ startDate: '2027-01-01', endDate: '2027-06-05', dest: 'Trip B' }) // 154 days
    store.addAbsence({ startDate: '2028-01-01', endDate: '2028-06-04', dest: 'Trip C' }) // 154 days (total 462 days)
    assert.strictEqual(store.isNaturalizationWindowShifted, true)
    assert.strictEqual(store.isNaturalization5YearLimitViolated, true)
    assert.strictEqual(store.isNaturalizationFinal12MoLimitViolated, false)
    // 5-year is warning (amber), final 12-month stays green
    assert.strictEqual(store.naturalization5YearRuleColor, 'warning')
    assert.strictEqual(store.naturalizationFinal12MoRuleColor, 'success')

    // Case 5: Compound shift (physical presence violation on baseline start followed by > 90-day violation on shifted window)
    store.clearAbsences()
    store.setVisaStartDate('2024-01-01')
    store.setUkArrivalDate('2024-01-01')
    // Absent across baseline start 2025-01-01 (shifts start to 2025-01-06)
    store.addAbsence({ startDate: '2024-12-30', endDate: '2025-01-06', dest: 'Start Trip' })
    // 89 absent days in 2029 (inside initial final 12 months) + 4 absent days in Jan 2030 (entering window when shifted to 2025-01-06)
    store.addAbsence({ startDate: '2029-06-01', endDate: '2029-08-30', dest: 'Summer 2029' }) // 89 full days
    store.addAbsence({ startDate: '2030-01-01', endDate: '2030-01-06', dest: 'New Year 2030' }) // 4 full days (Jan 2-5)
    assert.strictEqual(store.isNaturalizationWindowShifted, true)
    assert.strictEqual(store.isAbsentOnBaselineStart, true)
    assert.strictEqual(store.isNaturalizationFinal12MoLimitViolated, true)
    assert.strictEqual(store.naturalizationFinal12MoRuleColor, 'warning')

    // Case 6: Leap-year sliding window accuracy when shifting across Feb 29 (2028-02-29)
    store.clearAbsences()
    store.setVisaStartDate('2023-02-25')
    store.setUkArrivalDate('2023-02-25')
    store.setIlrApprovedDate('2032-02-25')
    // Baseline naturalisation window: 2028-02-25 to 2033-02-25 (crosses leap day 2028-02-29)
    // Add trip across 2028-02-24 to 2028-03-05 forcing window shift across 2028-02-29
    store.addAbsence({ startDate: '2028-02-24', endDate: '2028-03-05', dest: 'Leap Year Shift' })
    // Add trip around 2033-02-28 to 2033-03-04 so targetIdx crosses leap-year boundary with absences
    store.addAbsence({ startDate: '2033-02-27', endDate: '2033-03-04', dest: 'Target Boundary Trip' })
    const exact5Yr = store.queryAbsentDaysInRange(
      store.naturalizationWindowStartDate,
      store.naturalizationTargetDate,
    )
    assert.strictEqual(store.naturalization5YearAbsence, exact5Yr)
  })

  it('should calculate date-to-date 12-month and 5-year periods accurately across leap years', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    // -------------------------------------------------------------------------
    // Scenario 1: Rolling 12-month period crossing a leap year (366 days)
    // 2023-06-01 to 2024-06-01 crosses Feb 29, 2024 (366 days elapsed).
    // Trip 1 (2023-06-01 to 2023-08-31) = 90 full absent days (June 2 to Aug 30)
    // Trip 2 (2024-03-02 to 2024-06-02) = 91 full absent days (March 3 to June 1)
    // In date-to-date 12-month window [2023-06-01, 2024-06-01], June 1 is included (181 days total).
    // In a fixed 365-day window [2023-06-01, 2024-05-31], June 1 would be omitted (180 days).
    // -------------------------------------------------------------------------
    store.setVisaStartDate('2023-06-01')
    store.setUkArrivalDate('2023-06-01')

    store.addAbsence({
      startDate: '2023-06-01',
      endDate: '2023-08-31',
      dest: 'Trip 1 (90 days)',
    })
    store.addAbsence({
      startDate: '2024-03-02',
      endDate: '2024-06-02',
      dest: 'Trip 2 (91 days ending June 1)',
    })

    // Date-to-date scan must capture all 181 days in the 366-day leap-year window
    assert.strictEqual(store.ilrQualifyingPeriod.baselineMax12MonthAbsence, 181)
    assert.strictEqual(store.isRuleExceeded, true)
    assert.strictEqual(store.isIlrWindowShifted, true)

    // Shifting forward: on 2023-06-03, June 2 drops out, bringing peak down to compliant 180 days
    assert.strictEqual(store.ilrQualifyingPeriod.windowStartDate, '2023-06-03')
    assert.strictEqual(store.settlementTargetDate, '2028-06-03')
    assert.strictEqual(store.max12MonthAbsence, 180)

    // -------------------------------------------------------------------------
    // Scenario 2: 5-year qualifying period spanning 2 leap years (1,827 days)
    // 2024-01-01 to 2029-01-01 crosses both 2024-02-29 and 2028-02-29.
    // -------------------------------------------------------------------------
    store.clearAbsences()
    store.setVisaStartDate('2024-01-01')
    store.setUkArrivalDate('2024-01-01')

    assert.strictEqual(store.settlementTargetDate, '2029-01-01')
    const days5YrSpan = Math.round(
      (parseDateUTC('2029-01-01').getTime() - parseDateUTC('2024-01-01').getTime()) / 86400000,
    )
    assert.strictEqual(days5YrSpan, 1827) // 2 leap years: 366 + 365 + 365 + 365 + 366 = 1827

    // Add trips across leap days
    store.addAbsence({ startDate: '2024-02-28', endDate: '2024-03-02', dest: 'Leap 2024 Trip' }) // 2 days (Feb 29, Mar 1)
    store.addAbsence({ startDate: '2028-02-28', endDate: '2028-03-02', dest: 'Leap 2028 Trip' }) // 2 days (Feb 29, Mar 1)
    store.addAbsence({ startDate: '2028-12-28', endDate: '2029-01-05', dest: 'Boundary Trip' }) // Dec 29 to Jan 4 (7 days total)

    const expected5YrAbs = store.queryAbsentDaysInRange('2024-01-01', '2029-01-01')
    assert.strictEqual(store.ilr5YearTotalAbsence, expected5YrAbs)

    // -------------------------------------------------------------------------
    // Scenario 3: Naturalisation final 12-month period crossing a leap year (366 days)
    // Baseline naturalisation window: 2023-06-01 to 2028-06-01
    // Final 12 months: 2027-06-01 to 2028-06-01 (crosses Feb 29, 2028, 366 days).
    // Total 91 absent days in final 12 months violates 90-day limit and shifts window.
    // -------------------------------------------------------------------------
    store.clearAbsences()
    store.setVisaStartDate('2023-06-01')
    store.setUkArrivalDate('2023-06-01')
    store.setIlrApprovedDate('2027-06-01')

    // Baseline window: 2023-06-01 to 2028-06-01. Final 12 months: 2027-06-01 to 2028-06-01
    store.addAbsence({
      startDate: '2027-06-01',
      endDate: '2027-07-17',
      dest: 'Final 12 Mo Trip 1 (45 days)',
    }) // June 2 to July 16 = 29 + 16 = 45 days
    store.addAbsence({
      startDate: '2028-04-16',
      endDate: '2028-06-02',
      dest: 'Final 12 Mo Trip 2 (46 days ending June 1)',
    }) // April 17 to June 1 = 14 + 31 + 1 = 46 days (45 + 46 = 91 days in 366-day span)

    assert.strictEqual(store.isNaturalizationFinal12MoLimitViolated, true)
    assert.strictEqual(store.isNaturalizationWindowShifted, true)
    assert.strictEqual(store.naturalizationWindowStartDate, '2023-06-03')
    assert.strictEqual(store.naturalizationTargetDate, '2028-06-03')
    assert.strictEqual(store.naturalizationFinal12MoAbsence, 90)
  })

  it('should test queryAbsentDaysInRange and isAbsentDay Segment Tree queries', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2020-01-01')
    store.addAbsence({ startDate: '2020-01-10', endDate: '2020-01-15', dest: 'Trip 1' }) // 11, 12, 13, 14 (4 days)

    // Segment tree O(1) point query
    assert.strictEqual(store.isAbsentDay(parseDateUTC('2020-01-09')), false)
    assert.strictEqual(store.isAbsentDay(parseDateUTC('2020-01-10')), false) // departure day excluded
    assert.strictEqual(store.isAbsentDay(parseDateUTC('2020-01-11')), true)
    assert.strictEqual(store.isAbsentDay(parseDateUTC('2020-01-14')), true)
    assert.strictEqual(store.isAbsentDay(parseDateUTC('2020-01-15')), false) // return day excluded

    // Segment tree range query
    assert.strictEqual(store.queryAbsentDaysInRange('2020-01-01', '2020-01-31'), 4)
    assert.strictEqual(store.queryAbsentDaysInRange('2020-01-12', '2020-01-13'), 2)
  })

  it('should track absences across the power-of-2 period (8,192 days) and enforce boundary limit', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2022-01-01')
    store.setUkArrivalDate('2022-01-01')

    // 8,192-day maximum return date (2022-01-01 + 8192 days = 2044-06-06)
    assert.strictEqual(store.getMaxSegmentTreeReturnDate('2022-01-01'), '2044-06-06')

    // Adding trip in Year 20 (2042) should succeed without error
    const tripYear20 = store.addAbsence({
      startDate: '2042-01-01',
      endDate: '2042-01-15',
      dest: 'Future Trip Year 20',
    })
    assert.ok(tripYear20.id)
    assert.strictEqual(store.queryAbsentDaysInRange('2042-01-01', '2042-01-15'), 13)

    // Route-neutral properties
    assert.strictEqual(store.ilrQualifyingPeriod.isLimitExceeded, false)
    assert.strictEqual(store.isNaturalizationLimitExceeded, false)

    // Adding trip beyond 8,192 days should throw validation error
    assert.throws(() => {
      store.addAbsence({
        startDate: '2044-06-01',
        endDate: '2044-06-10',
        dest: 'Beyond Capacity',
      })
    }, /Return date cannot be later than 20 years from visa start date/)
  })

  it('should preserve all backup fields including visa_expiry_date in full backup export and import', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaAndArrivalDates({
      visaStartDate: '2021-03-01',
      visaExpiryDate: '2023-09-01',
      ukArrivalDate: '2021-03-10',
      ilrApprovedDate: '2026-03-01',
    })

    const addedAbsence = store.addAbsence({
      startDate: '2022-01-05',
      endDate: '2022-01-20',
      dest: 'Winter Break',
    })
    const originalAbsenceId = addedAbsence.id

    const fullYaml = exportFullBackup(store, { getDocumentsExportData: () => [] })
    assert.ok(fullYaml.includes(`id: ${originalAbsenceId}`))
    assert.ok(
      fullYaml.includes('visa_expiry_date: 2023-09-01') ||
        fullYaml.includes("visa_expiry_date: '2023-09-01'"),
    )
    assert.ok(
      fullYaml.includes('ilr_approved_date: 2026-03-01') ||
        fullYaml.includes("ilr_approved_date: '2026-03-01'"),
    )

    // Clear store and re-import
    store.clearAbsences()
    store.importYAML(fullYaml)

    assert.strictEqual(store.visaStartDate, '2021-03-01')
    assert.strictEqual(store.visaExpiryDate, '2023-09-01')
    assert.strictEqual(store.ukArrivalDate, '2021-03-10')
    assert.strictEqual(store.ilrApprovedDate, '2026-03-01')
    const nonArrivalAbsences = store.absences.filter((a) => !a.isAutoArrival)
    assert.strictEqual(nonArrivalAbsences.length, 1)
    assert.strictEqual(nonArrivalAbsences[0].id, originalAbsenceId)
  })

  it('should export absence record IDs and preserve them on import, resolving duplicate or blank IDs', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2021-01-01')
    store.addAbsence({
      id: 'trip_fixed_001',
      startDate: '2021-05-01',
      endDate: '2021-05-10',
      dest: 'Paris',
    })
    store.addAbsence({
      id: 'trip_fixed_002',
      startDate: '2021-08-01',
      endDate: '2021-08-15',
      dest: 'Tokyo',
    })

    const exportedYaml = store.exportYAML()
    assert.ok(exportedYaml.includes('trip_fixed_001'))
    assert.ok(exportedYaml.includes('trip_fixed_002'))

    // Re-import and verify IDs match
    store.clearAbsences()
    store.importYAML(exportedYaml)

    const imported = store.absences.filter((a) => !a.isAutoArrival)
    assert.strictEqual(imported.length, 2)
    assert.strictEqual(imported[0].id, 'trip_fixed_001')
    assert.strictEqual(imported[1].id, 'trip_fixed_002')

    // Test import with duplicate ID or omitted ID
    const yamlWithDuplicatesAndBlanks = `
visa_start_date: '2021-01-01'
absences:
  - id: 'shared_id'
    startDate: '2021-05-01'
    endDate: '2021-05-10'
    dest: 'Paris'
  - id: 'shared_id'
    startDate: '2021-06-01'
    endDate: '2021-06-10'
    dest: 'Berlin'
  - startDate: '2021-07-01'
    endDate: '2021-07-10'
    dest: 'Rome'
`
    store.clearAbsences()
    store.importYAML(yamlWithDuplicatesAndBlanks)

    const reimported = store.absences.filter((a) => !a.isAutoArrival)
    assert.strictEqual(reimported.length, 3)
    assert.strictEqual(reimported[0].id, 'shared_id')
    assert.ok(reimported[1].id && reimported[1].id !== 'shared_id')
    assert.ok(reimported[2].id && reimported[2].id.length > 0)
  })
})

describe('IndexedDB & Storage Migration', () => {
  it('should store, retrieve, and delete items via dbService', async () => {
    await dbService.clear()
    await dbService.setItem('test_key', { foo: 'bar' })
    const val = await dbService.getItem('test_key')
    assert.deepStrictEqual(val, { foo: 'bar' })

    await dbService.removeItem('test_key')
    const valAfter = await dbService.getItem('test_key')
    assert.strictEqual(valAfter, null)
  })

  it('should automatically migrate legacy localStorage keys to IndexedDB', async () => {
    await dbService.clear()
    if (typeof globalThis.localStorage === 'undefined') {
      const storage = new Map()
      globalThis.localStorage = {
        getItem: (k) => storage.get(k) || null,
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k),
        clear: () => storage.clear(),
      }
    }
    localStorage.clear()
    localStorage.setItem('bno_visa_start_date', '2022-05-01')
    localStorage.setItem(
      'bno_tracker_documents_v1',
      JSON.stringify({ lifeInUk: { status: 'passed' } }),
    )

    await dbService.migrateFromLocalStorage(['bno_visa_start_date', 'bno_tracker_documents_v1'])

    assert.strictEqual(localStorage.getItem('bno_visa_start_date'), null)
    assert.strictEqual(localStorage.getItem('bno_tracker_documents_v1'), null)

    const visaStart = await dbService.getItem('bno_visa_start_date')
    const docs = await dbService.getItem('bno_tracker_documents_v1')

    assert.strictEqual(visaStart, '2022-05-01')
    assert.deepStrictEqual(docs, { lifeInUk: { status: 'passed' } })
  })

  it('should initialize absents and documents stores asynchronously via initStore', async () => {
    await dbService.clear()
    await dbService.setItem('bno_visa_start_date', '2021-01-01')

    setActivePinia(createPinia())
    const absentsStore = useAbsentsStore()
    const documentsStore = useDocumentsStore()

    await absentsStore.initStore()
    await documentsStore.initStore()

    assert.strictEqual(absentsStore.visaStartDate, '2021-01-01')
    assert.strictEqual(absentsStore.isInitialized, true)
    assert.strictEqual(documentsStore.isInitialized, true)
  })

  it('should preserve absence records and key dates across store re-initialization', async () => {
    await dbService.clear()
    setActivePinia(createPinia())
    const absentsStore1 = useAbsentsStore()
    await absentsStore1.initStore()

    absentsStore1.setVisaAndArrivalDates({
      visaStartDate: '2022-01-01',
      ukArrivalDate: '2022-01-10',
    })
    absentsStore1.addAbsence({
      startDate: '2022-06-01',
      endDate: '2022-06-15',
      dest: 'Japan',
    })

    // Allow watchers and async setItem to finish
    await new Promise((r) => setTimeout(r, 50))

    // Re-initialize store in new Pinia context
    setActivePinia(createPinia())
    const absentsStore2 = useAbsentsStore()
    await absentsStore2.initStore()

    assert.strictEqual(absentsStore2.visaStartDate, '2022-01-01')
    assert.strictEqual(absentsStore2.ukArrivalDate, '2022-01-10')

    const userTrips = absentsStore2.absences.filter((a) => !a.isAutoArrival)
    assert.strictEqual(userTrips.length, 1)
    assert.strictEqual(userTrips[0].dest, 'Japan')
    assert.strictEqual(userTrips[0].startDate, '2022-06-01')
  })
})

describe('Multi-Stop Trip Support', () => {
  it('should store and retrieve multi-stop trip records with stops array', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2022-01-01')
    const multiStopItem = store.addAbsence({
      startDate: '2022-06-01',
      endDate: '2022-06-15',
      dest: 'Tokyo ➔ Osaka',
      stops: [
        { date: '2022-06-01', dest: 'Tokyo' },
        { date: '2022-06-08', dest: 'Osaka' },
        { date: '2022-06-15', dest: '' },
      ],
    })

    assert.strictEqual(multiStopItem.startDate, '2022-06-01')
    assert.strictEqual(multiStopItem.endDate, '2022-06-15')
    assert.strictEqual(multiStopItem.stops.length, 3)
    assert.strictEqual(multiStopItem.stops[0].dest, 'Tokyo')
    assert.strictEqual(multiStopItem.stops[1].dest, 'Osaka')
  })

  it('should export and import multi-stop trip records seamlessly in YAML', () => {
    localStorage.clear()
    setActivePinia(createPinia())
    const store = useAbsentsStore()

    store.setVisaStartDate('2022-01-01')
    store.addAbsence({
      startDate: '2022-06-01',
      endDate: '2022-06-15',
      dest: 'Tokyo ➔ Osaka',
      stops: [
        { date: '2022-06-01', dest: 'Tokyo' },
        { date: '2022-06-08', dest: 'Osaka' },
        { date: '2022-06-15', dest: '' },
      ],
    })

    const yaml = store.exportYAML()
    assert.ok(yaml.includes('stops:'))

    store.clearAbsences()
    store.importYAML(yaml)

    const importedTrips = store.absences.filter((a) => !a.isAutoArrival)
    assert.strictEqual(importedTrips.length, 1)
    assert.strictEqual(importedTrips[0].startDate, '2022-06-01')
    assert.strictEqual(importedTrips[0].endDate, '2022-06-15')
    assert.strictEqual(importedTrips[0].stops.length, 3)
    assert.strictEqual(importedTrips[0].stops[1].dest, 'Osaka')
  })
})

describe('Date Utilities Edge Cases', () => {
  it('should handle invalid date string inputs safely', () => {
    assert.strictEqual(parseDateUTC('invalid-date'), null)
    assert.strictEqual(parseDateUTC('2024-13-45'), null)
    assert.strictEqual(parseDateUTC(null), null)
    assert.strictEqual(parseDateUTC(undefined), null)
    assert.strictEqual(parseDateUTC(12345), null)
    assert.strictEqual(parseDateUTC(new Date(NaN)), null)

    assert.strictEqual(formatDateUTC(null), '')
    assert.strictEqual(formatDateUTC(new Date(NaN)), '')

    assert.strictEqual(normalizeDate('not-a-date'), 'not-a-date')
    assert.strictEqual(normalizeDate(undefined), '')

    assert.strictEqual(getOneDayBefore('invalid-date'), '')
    assert.strictEqual(getOneDayBefore(''), '')

    assert.strictEqual(getMaxSegmentTreeReturnDate('invalid-date'), null)
    assert.strictEqual(getMaxSegmentTreeReturnDate(''), null)

    assert.strictEqual(calculateDays('2024-01-15', '2024-01-10'), 0)
    assert.strictEqual(calculateDays('', '2024-01-10'), 0)
    assert.strictEqual(calculateDays('2024-01-10', ''), 0)

    assert.strictEqual(formatDisplayDate('invalid-date'), '')
  })

  it('should handle leap years correctly in date calculations', () => {
    // 2024 is a leap year (Feb 29 exists)
    const feb28 = parseDateUTC('2024-02-28')
    assert.notStrictEqual(feb28, null)

    assert.strictEqual(getOneDayBefore('2024-03-01'), '2024-02-29')
    // Departure 2024-02-28, Return 2024-03-01 -> full day absent is Feb 29 (1 day)
    assert.strictEqual(calculateDays('2024-02-28', '2024-03-01'), 1)
  })
})

describe('AbsenceSegmentTree Edge Cases', () => {
  it('should handle zero size tree safely', () => {
    const tree = new AbsenceSegmentTree(0)
    tree.build([{ startIdx: 0, endIdx: 0 }])
    assert.strictEqual(tree.query(0, 5), 0)
    assert.strictEqual(tree.queryPoint(0), 0)
    tree.updateRange(0, 5, 1)
    assert.strictEqual(tree.query(0, 5), 0)
  })

  it('should handle empty or null build arguments', () => {
    const tree = new AbsenceSegmentTree(5)
    tree.build(null)
    assert.strictEqual(tree.query(0, 4), 0)

    tree.build([])
    assert.strictEqual(tree.query(0, 4), 0)

    tree.build([null, undefined, { start: 1, end: 2 }])
    assert.strictEqual(tree.query(0, 4), 2)
  })

  it('should handle invalid range queries gracefully', () => {
    const tree = new AbsenceSegmentTree(5)
    tree.updateRange(0, 4, 1)
    assert.strictEqual(tree.query(3, 1), 0) // start > end
    assert.strictEqual(tree.query(-10, -5), 0) // out of bounds left
    assert.strictEqual(tree.query(10, 20), 0) // out of bounds right
  })

  it('should support power-of-2 capacity (8,192 days) with fast point and range queries', () => {
    const days = 8192
    const tree = new AbsenceSegmentTree(days)

    assert.strictEqual(tree.cap, 8192)
    assert.strictEqual(tree.tree.length, 2 * days)
    assert.strictEqual(tree.leafCover.length, days)

    // Range in Year 22 (e.g. day 8000 to 8030)
    tree.updateRange(8000, 8030, 1)
    assert.strictEqual(tree.queryPoint(8000), 1)
    assert.strictEqual(tree.queryPoint(8030), 1)
    assert.strictEqual(tree.queryPoint(8031), 0)
    assert.strictEqual(tree.query(8000, 8030), 31)
    assert.strictEqual(tree.query(0, 8191), 31)
  })
})

describe('Document Store Helper Operations', () => {
  it('should initialize documents store and support adding/updating addresses', async () => {
    if (typeof globalThis.localStorage === 'undefined') {
      const storage = new Map()
      globalThis.localStorage = {
        getItem: (k) => storage.get(k) || null,
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k),
        clear: () => storage.clear(),
      }
    }
    await dbService.clear()
    setActivePinia(createPinia())
    const docStore = useDocumentsStore()
    await docStore.initStore()

    assert.strictEqual(docStore.addressHistory.length, 0)

    const addr1 = docStore.addAddress({
      startDate: '2023-01-01',
      endDate: '2024-01-01',
      addressLine1: '123 Main St, London',
      postcode: 'SW1A 1AA',
    })
    assert.ok(addr1.id)
    assert.strictEqual(docStore.addressHistory.length, 1)

    const addr2 = docStore.addAddress({
      startDate: '2022-01-01',
      endDate: '2022-12-31',
      addressLine1: '456 Old Rd, Manchester',
      postcode: 'M1 1AA',
    })

    // Address history should sort in descending order of move-in date (addr1 from 2023 before addr2 from 2022)
    assert.strictEqual(docStore.addressHistory.length, 2)
    assert.strictEqual(docStore.addressHistory[0].id, addr1.id)

    docStore.updateAddress(addr2.id, { addressLine1: '456 Updated Rd, Manchester' })
    assert.strictEqual(docStore.addressHistory[1].addressLine1, '456 Updated Rd, Manchester')
    // Partial update must preserve omitted fields instead of wiping them
    assert.strictEqual(docStore.addressHistory[1].startDate, '2022-01-01')
    assert.strictEqual(docStore.addressHistory[1].endDate, '2022-12-31')
    assert.strictEqual(docStore.addressHistory[1].postcode, 'M1 1AA')

    docStore.deleteAddress(addr1.id)
    assert.strictEqual(docStore.addressHistory.length, 1)
  })

  it('should support linking, retrieving, and unlinking files for address entries', async () => {
    await dbService.clear()
    setActivePinia(createPinia())
    const docStore = useDocumentsStore()
    await docStore.initStore()

    const addr = docStore.addAddress({
      startDate: '2023-01-01',
      addressLine1: '10 Downing Street',
      postcode: 'SW1A 2AA',
    })

    // Simulate uploading a file linked to address
    const fakeFile = new File(['sample content'], 'tenancy_agreement.pdf', {
      type: 'application/pdf',
    })

    const uploaded = await docStore.uploadFile(fakeFile, 'addresses', {
      linkedAddressId: addr.id,
    })

    assert.strictEqual(uploaded.linkedAddressId, addr.id)
    assert.strictEqual(docStore.getFilesForAddress(addr.id).length, 1)
    assert.strictEqual(docStore.getFilesForAddress(addr.id)[0].name, 'tenancy_agreement.pdf')

    // Link file to checklist item instead
    await docStore.linkFileToChecklist(uploaded.id, 1, 'housing_proof')
    assert.strictEqual(docStore.getFilesForAddress(addr.id).length, 0)
    assert.strictEqual(docStore.getFilesForItem(1, 'housing_proof').length, 1)

    // Link file back to address
    await docStore.linkFileToAddress(uploaded.id, addr.id)
    assert.strictEqual(docStore.getFilesForAddress(addr.id).length, 1)
    assert.strictEqual(docStore.getFilesForItem(1, 'housing_proof').length, 0)

    // Unlink file
    await docStore.unlinkFileFromChecklist(uploaded.id)
    assert.strictEqual(docStore.getFilesForAddress(addr.id).length, 0)

    // Link again and delete address -> should auto-unlink
    await docStore.linkFileToAddress(uploaded.id, addr.id)
    assert.strictEqual(docStore.getFilesForAddress(addr.id).length, 1)
    await docStore.deleteAddress(addr.id)
    assert.strictEqual(docStore.getFilesForAddress(addr.id).length, 0)
  })

  it('should manage National Insurance number state and NHS vault folder', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const docStore = useDocumentsStore()
    await docStore.initStore()

    // Verify NHS folder exists in store folders
    const nhsFolder = docStore.folders.find((f) => f.id === 'nhs')
    assert.notStrictEqual(nhsFolder, undefined)
    assert.strictEqual(nhsFolder.label, 'NHS')

    // Initial state
    assert.strictEqual(docStore.nationalInsurance.status, 'not_applied')
    assert.strictEqual(docStore.nationalInsurance.number, '')

    // Update National Insurance details with unformatted string and verify auto-received status
    docStore.updateNationalInsurance({
      number: 'qq123456a',
      notes: 'HMRC confirmation letter received',
    })

    assert.strictEqual(docStore.nationalInsurance.number, 'QQ 12 34 56 A')
    assert.strictEqual(docStore.nationalInsurance.status, 'received')

    // Test formatNin utility directly
    assert.strictEqual(formatNin('qq123456a'), 'QQ 12 34 56 A')
    assert.strictEqual(formatNin('QQ 12 34 56 A'), 'QQ 12 34 56 A')
    assert.strictEqual(formatNin('qq-12-34-56-a'), 'QQ 12 34 56 A')
    assert.strictEqual(formatNin('qq12'), 'QQ 12')
    assert.strictEqual(formatNin(''), '')

    // Reset store
    docStore.resetAll()
    assert.strictEqual(docStore.nationalInsurance.number, '')
    assert.strictEqual(docStore.nationalInsurance.status, 'not_applied')
  })
})

describe('Backup Service Parsing & Error Handling', () => {
  it('should throw explicit error on invalid or empty YAML input', () => {
    assert.throws(() => parseYAML(''), /must be a non-empty string/)
    assert.throws(() => parseYAML(null), /must be a non-empty string/)
  })
})

describe('Residence Checklist Date Range Hints (UTC Consistency)', () => {
  it('should compute exact UTC date ranges for residence years 1 to 5', () => {
    const baseDateStr = '2024-01-15'
    const start = parseDateUTC(baseDateStr)

    const computeRange = (year) => {
      const yearStart = new Date(start)
      yearStart.setUTCFullYear(start.getUTCFullYear() + (year - 1))

      const yearEnd = new Date(start)
      yearEnd.setUTCFullYear(start.getUTCFullYear() + year)
      yearEnd.setUTCDate(yearEnd.getUTCDate() - 1)

      return `${formatDateUTC(yearStart)} to ${formatDateUTC(yearEnd)}`
    }

    assert.strictEqual(computeRange(1), '2024-01-15 to 2025-01-14')
    assert.strictEqual(computeRange(2), '2025-01-15 to 2026-01-14')
    assert.strictEqual(computeRange(3), '2026-01-15 to 2027-01-14')
    assert.strictEqual(computeRange(4), '2027-01-15 to 2028-01-14')
    assert.strictEqual(computeRange(5), '2028-01-15 to 2029-01-14')
  })
})
