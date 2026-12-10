import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis
}
import 'fake-indexeddb/auto'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'

import {
  B2_EFFECTIVE_DATE,
  SELT_PROVIDER_CATALOG,
  getRequiredEnglishLevelInfo,
  getSeltTestOptions,
  normalizeEnglishTestRecord,
} from '../src/constants/english.js'
import { useAbsentsStore } from '../src/stores/absents.js'
import { useDocumentsStore } from '../src/stores/documents.js'
import { useProfilesStore } from '../src/stores/profiles.js'
import { importBackup } from '../src/services/backupService.js'
import * as dbService from '../src/services/dbService.js'

describe('English Language Requirement (B1/B2) Logic & Reactivity', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    await dbService.clear()
  })

  describe('getRequiredEnglishLevelInfo cutoff & transition evaluation', () => {
    it('defaults to B1 when no dates are configured', () => {
      const info = getRequiredEnglishLevelInfo()
      assert.strictEqual(info.requiredLevel, 'B1')
      assert.strictEqual(info.source, 'default')
      assert.strictEqual(info.isTransitionWindow, false)
      assert.strictEqual(info.effectiveDate, B2_EFFECTIVE_DATE)
    })

    it('returns B1 without transition warning when both earliest and target dates precede 2028-03-01', () => {
      const info = getRequiredEnglishLevelInfo({
        earliestApplicationDate: '2028-01-31',
        targetDate: '2028-02-28',
      })
      assert.strictEqual(info.requiredLevel, 'B1')
      assert.strictEqual(info.source, 'earliest_application')
      assert.strictEqual(info.isTransitionWindow, false)
    })

    it('flags transition window when earliestApplicationDate < 2028-03-01 <= targetDate', () => {
      const info = getRequiredEnglishLevelInfo({
        earliestApplicationDate: '2028-02-15',
        targetDate: '2028-03-14',
      })
      assert.strictEqual(info.requiredLevel, 'B1')
      assert.strictEqual(info.source, 'earliest_application')
      assert.strictEqual(info.isTransitionWindow, true)
    })

    it('returns B2 when earliestApplicationDate is on or after 2028-03-01', () => {
      const info = getRequiredEnglishLevelInfo({
        earliestApplicationDate: '2028-03-01',
        targetDate: '2028-03-29',
      })
      assert.strictEqual(info.requiredLevel, 'B2')
      assert.strictEqual(info.source, 'earliest_application')
      assert.strictEqual(info.isTransitionWindow, false)
    })

    it('prioritizes ilrApprovedDate over earliestApplicationDate', () => {
      const earlyApproval = getRequiredEnglishLevelInfo({
        ilrApprovedDate: '2028-02-10',
        earliestApplicationDate: '2028-04-01',
        targetDate: '2028-04-29',
      })
      assert.strictEqual(earlyApproval.requiredLevel, 'B1')
      assert.strictEqual(earlyApproval.source, 'ilr_approved')
      assert.strictEqual(earlyApproval.isTransitionWindow, false)

      const lateApproval = getRequiredEnglishLevelInfo({
        ilrApprovedDate: '2028-03-05',
        earliestApplicationDate: '2027-01-01',
        targetDate: '2027-01-29',
      })
      assert.strictEqual(lateApproval.requiredLevel, 'B2')
      assert.strictEqual(lateApproval.source, 'ilr_approved')
    })
  })

  describe('Pinia store reactivity across visa dates and absences', () => {
    it('flips requiredEnglishLevel and auto-syncs not_started level and testName when visaStartDate changes', async () => {
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B1')
      assert.strictEqual(documentsStore.englishTest.level, 'B1')
      assert.strictEqual(
        documentsStore.englishTest.testName,
        'GESE Grade 5 (Speaking & Listening)',
      )

      // 2023-06-01 visa start -> earliest ILR in May 2028 (>= 2028-03-01 -> B2)
      absentsStore.setVisaStartDate('2023-06-01')
      await nextTick()

      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')
      assert.strictEqual(documentsStore.englishTest.level, 'B2')
      assert.strictEqual(documentsStore.englishTest.testName, 'ISE II (4 skills)')

      // Changing back to 2022-01-01 -> earliest ILR in Dec 2026 (< 2028-03-01 -> B1)
      absentsStore.setVisaStartDate('2022-01-01')
      await nextTick()

      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B1')
      assert.strictEqual(documentsStore.englishTest.level, 'B1')
      assert.strictEqual(
        documentsStore.englishTest.testName,
        'GESE Grade 5 (Speaking & Listening)',
      )
    })

    it('flips requiredEnglishLevel to B2 when an >180-day absence delays ILR past 2028-03-01', async () => {
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      // Baseline earliest app ~2027-12-18 (B1)
      absentsStore.setVisaStartDate('2023-01-15')
      await nextTick()
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B1')

      // 203-day absence in mid-2023 shifts the compliant 5-year window past 2023-04-01 -> earliest ILR >= 2028-03-01
      absentsStore.addAbsence({
        startDate: '2023-03-20',
        endDate: '2023-10-10',
        dest: 'Hong Kong',
      })
      await nextTick()

      assert.strictEqual(absentsStore.ilrQualifyingPeriod.isShifted, true)
      assert.ok(absentsStore.ilrQualifyingPeriod.earliestApplicationDate >= B2_EFFECTIVE_DATE)
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')
      assert.strictEqual(documentsStore.englishTest.level, 'B2')
    })

    it('preserves passed B1 record on B2 shift, flags mismatch, and blocks readiness credit', async () => {
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      absentsStore.setVisaStartDate('2022-01-01')
      await nextTick()

      for (const pathway of ['selt', 'enic_statement', 'previous_visa']) {
        absentsStore.setVisaStartDate('2022-01-01')
        await nextTick()

        documentsStore.updateEnglishTest({
          type: pathway,
          level: 'B1',
          status: 'passed',
          referenceNo: 'REF-B1',
        })
        assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)
        assert.strictEqual(documentsStore.isEnglishPassed, true)
        assert.strictEqual(documentsStore.overallReadinessPercent, 25)

        // Shift ILR past March 2028
        absentsStore.setVisaStartDate('2023-06-01')
        await nextTick()

        assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')
        assert.strictEqual(documentsStore.englishTest.status, 'passed')
        assert.strictEqual(documentsStore.englishTest.level, 'B1')
        assert.strictEqual(documentsStore.englishTest.referenceNo, 'REF-B1')
        assert.strictEqual(documentsStore.isEnglishLevelMismatch, true)
        assert.strictEqual(documentsStore.isEnglishPassed, false)
        assert.strictEqual(documentsStore.overallReadinessPercent, 0)
      }
    })

    it('accepts passed B2 under B1 requirement and treats uk_degree, uk_school, and exempt as level-agnostic', async () => {
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      absentsStore.setVisaStartDate('2022-01-01')
      await nextTick()

      documentsStore.updateEnglishTest({
        type: 'selt',
        level: 'B2',
        status: 'passed',
      })
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B1')
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)
      assert.strictEqual(documentsStore.isEnglishPassed, true)

      absentsStore.setVisaStartDate('2023-06-01')
      await nextTick()
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')

      for (const pathway of ['uk_degree', 'uk_school']) {
        documentsStore.updateEnglishTest({ type: pathway, status: 'passed' })
        assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)
        assert.strictEqual(documentsStore.isEnglishPassed, true)
      }

      documentsStore.updateEnglishTest({ type: 'exempt', status: 'not_started' })
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)
      assert.strictEqual(documentsStore.isEnglishPassed, true)
    })

    it('flags scheduled B1 under B2 requirement and withholds half-point readiness credit', async () => {
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      absentsStore.setVisaStartDate('2023-06-01')
      await nextTick()

      documentsStore.updateEnglishTest({
        type: 'selt',
        level: 'B1',
        status: 'scheduled',
      })

      assert.strictEqual(documentsStore.isEnglishLevelMismatch, true)
      assert.strictEqual(documentsStore.isEnglishPassed, false)
      assert.strictEqual(documentsStore.overallReadinessPercent, 0)
    })
  })

  describe('Backward compatibility & SELT catalog', () => {
    it('migrates legacy b1_selt and Pearson (PTE Academic UKVI) records accurately', () => {
      const migratedPassed = normalizeEnglishTestRecord(
        {
          type: 'b1_selt',
          provider: 'Pearson (PTE Academic UKVI)',
          status: 'passed',
          referenceNo: 'PTE-999',
        },
        'B2',
      )

      assert.strictEqual(migratedPassed.type, 'selt')
      assert.strictEqual(migratedPassed.level, 'B1')
      assert.strictEqual(migratedPassed.provider, 'Pearson')
      assert.strictEqual(migratedPassed.testName, 'PTE Academic UKVI (4 skills)')
      assert.strictEqual(migratedPassed.status, 'passed')
      assert.strictEqual(migratedPassed.referenceNo, 'PTE-999')

      const migratedNotStarted = normalizeEnglishTestRecord(
        {
          type: 'b1_selt',
          provider: 'Trinity College London',
          status: 'not_started',
        },
        'B2',
      )
      assert.strictEqual(migratedNotStarted.type, 'selt')
      assert.strictEqual(migratedNotStarted.level, 'B2')
      assert.strictEqual(migratedNotStarted.testName, 'ISE II (4 skills)')
    })

    it('syncs not_started legacy b1_selt and v2 B1 records to B2 during importBackup while preserving passed B1 records', async () => {
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      const legacyNotStartedYaml = [
        'visa_start_date: 2023-06-01',
        'documents:',
        '  englishTest:',
        '    type: b1_selt',
        '    provider: Trinity College London',
        '    status: not_started',
      ].join('\n')

      importBackup(legacyNotStartedYaml, absentsStore, documentsStore)
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')
      assert.strictEqual(documentsStore.englishTest.type, 'selt')
      assert.strictEqual(documentsStore.englishTest.level, 'B2')
      assert.strictEqual(documentsStore.englishTest.testName, 'ISE II (4 skills)')
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)

      const v2NotStartedB1Yaml = [
        'visa_start_date: 2023-06-01',
        'documents:',
        '  englishTest:',
        '    type: selt',
        '    level: B1',
        '    provider: Trinity College London',
        '    testName: GESE Grade 5 (Speaking & Listening)',
        '    status: not_started',
      ].join('\n')

      importBackup(v2NotStartedB1Yaml, absentsStore, documentsStore)
      assert.strictEqual(documentsStore.englishTest.level, 'B2')
      assert.strictEqual(documentsStore.englishTest.testName, 'ISE II (4 skills)')
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)

      const legacyPassedB1Yaml = [
        'visa_start_date: 2023-06-01',
        'documents:',
        '  englishTest:',
        '    type: b1_selt',
        '    provider: Trinity College London',
        '    status: passed',
        '    referenceNo: TCL-PASS',
      ].join('\n')

      importBackup(legacyPassedB1Yaml, absentsStore, documentsStore)
      assert.strictEqual(documentsStore.englishTest.level, 'B1')
      assert.strictEqual(documentsStore.englishTest.status, 'passed')
      assert.strictEqual(documentsStore.englishTest.referenceNo, 'TCL-PASS')
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, true)
    })

    it('preserves a saved non-default B2 testName during concurrent store hydration and flags manual B1 under B2 when not_started', async () => {
      await dbService.setItem('bno_visa_start_date', '2023-06-01')
      await dbService.setItem('bno_tracker_documents_v1', {
        englishTest: {
          type: 'selt',
          level: 'B2',
          provider: 'Trinity College London',
          testName: 'GESE Grade 7–9 (Speaking & Listening)',
          status: 'not_started',
        },
      })

      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()

      // Intentionally start documentsStore hydration before absentsStore completes
      await Promise.all([documentsStore.initStore(), absentsStore.initStore()])
      await nextTick()

      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')
      assert.strictEqual(documentsStore.englishTest.level, 'B2')
      assert.strictEqual(
        documentsStore.englishTest.testName,
        'GESE Grade 7–9 (Speaking & Listening)',
      )
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)

      // Manual selection of B1 while required level is B2 surfaces mismatch immediately
      documentsStore.updateEnglishTest({ level: 'B1' })
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, true)
    })

    it('preserves target profile documents when switching between B1 and B2 profiles', async () => {
      const profilesStore = useProfilesStore()
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()

      await profilesStore.initStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      // Profile A (Main Applicant): B1, not_started, distinct address
      const profileAId = profilesStore.activeProfileId
      absentsStore.setVisaStartDate('2022-01-01')
      await nextTick()
      documentsStore.addAddress({
        addressLine1: '10 Downing Street',
        city: 'London',
        postcode: 'SW1A 2AA',
        startDate: '2022-01-15',
        isCurrent: true,
        housingStatus: 'rented',
      })
      await new Promise((r) => setTimeout(r, 20))

      // Create Profile B and set distinct B2 dates + address
      const profileB = await profilesStore.createProfile('Spouse B2')
      absentsStore.setVisaStartDate('2023-06-01')
      await nextTick()
      documentsStore.addAddress({
        addressLine1: '221B Baker Street',
        city: 'London',
        postcode: 'NW1 6XE',
        startDate: '2023-06-15',
        isCurrent: true,
        housingStatus: 'rented',
      })
      await new Promise((r) => setTimeout(r, 20))

      // Switch Profile B -> A (B2 -> B1) and verify Profile A's address is intact
      await profilesStore.switchProfile(profileAId)
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B1')
      assert.strictEqual(documentsStore.englishTest.level, 'B1')
      assert.strictEqual(documentsStore.addressHistory.length, 1)
      assert.strictEqual(documentsStore.addressHistory[0].addressLine1, '10 Downing Street')

      // Switch Profile A -> B (B1 -> B2) and verify Profile B's address was not clobbered by A
      await profilesStore.switchProfile(profileB.id)
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')
      assert.strictEqual(documentsStore.englishTest.level, 'B2')
      assert.strictEqual(documentsStore.addressHistory.length, 1)
      assert.strictEqual(documentsStore.addressHistory[0].addressLine1, '221B Baker Street')
    })

    it('resets stale B1 level to required B2 when switching from non-level-sensitive pathway while not_started', async () => {
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      absentsStore.setVisaStartDate('2023-06-01')
      await nextTick()
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')

      // Simulate a not_started record carrying a stale B1 level on a non-level-sensitive pathway
      documentsStore.updateEnglishTest({
        type: 'uk_degree',
        level: 'B1',
        status: 'not_started',
      })

      // Switching back into level-sensitive pathways while not_started should sync level to B2
      for (const pathway of ['selt', 'enic_statement', 'previous_visa']) {
        documentsStore.updateEnglishTest({
          type: 'uk_degree',
          level: 'B1',
          status: 'not_started',
        })
        documentsStore.updateEnglishTest({ type: pathway })
        assert.strictEqual(documentsStore.englishTest.level, 'B2')
        assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)
        if (pathway === 'selt') {
          assert.strictEqual(documentsStore.englishTest.testName, 'ISE II (4 skills)')
        }
      }

      // Switching when status is passed should preserve the recorded B1 level and flag mismatch
      documentsStore.updateEnglishTest({
        type: 'uk_degree',
        level: 'B1',
        status: 'passed',
      })
      documentsStore.updateEnglishTest({ type: 'enic_statement' })
      assert.strictEqual(documentsStore.englishTest.level, 'B1')
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, true)

      // Toggling status back from passed B1 to not_started under B2 should sync level to B2
      documentsStore.updateEnglishTest({ type: 'selt', level: 'B1', status: 'passed' })
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, true)
      documentsStore.updateEnglishTest({ status: 'not_started' })
      assert.strictEqual(documentsStore.englishTest.level, 'B2')
      assert.strictEqual(documentsStore.englishTest.testName, 'ISE II (4 skills)')
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, false)
    })

    it('migrates legacy b1_selt from IndexedDB initStore and YAML importData', async () => {
      await dbService.setItem('bno_visa_start_date', '2023-06-01')
      await dbService.setItem('bno_tracker_documents_v1', {
        englishTest: {
          type: 'b1_selt',
          provider: 'Trinity College London',
          status: 'passed',
          referenceNo: 'TCL-OLD',
        },
      })

      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      assert.strictEqual(documentsStore.englishTest.type, 'selt')
      assert.strictEqual(documentsStore.englishTest.level, 'B1')
      assert.strictEqual(documentsStore.isEnglishLevelMismatch, true)

      documentsStore.importData({
        documents: {
          englishTest: {
            type: 'b1_selt',
            provider: 'IELTS SELT Consortium',
            status: 'passed',
            testDate: '2024-02-01',
          },
        },
      })
      assert.strictEqual(documentsStore.englishTest.type, 'selt')
      assert.strictEqual(documentsStore.englishTest.level, 'B1')
      assert.strictEqual(documentsStore.englishTest.provider, 'IELTS SELT Consortium')
      assert.strictEqual(
        documentsStore.englishTest.testName,
        'IELTS Life Skills B1 (Speaking & Listening)',
      )
    })

    it('returns non-empty B1 and B2 test options with Other fallback for every SELT provider', () => {
      for (const entry of SELT_PROVIDER_CATALOG) {
        const b1Opts = getSeltTestOptions(entry.id, 'B1')
        const b2Opts = getSeltTestOptions(entry.id, 'B2')

        assert.ok(b1Opts.length > 0, `Expected B1 tests for ${entry.id}`)
        assert.ok(b2Opts.length > 0, `Expected B2 tests for ${entry.id}`)
        assert.ok(b1Opts.includes('Other'), `Expected Other fallback in B1 for ${entry.id}`)
        assert.ok(b2Opts.includes('Other'), `Expected Other fallback in B2 for ${entry.id}`)
      }
    })

    it('keeps isInitialized false and avoids overwriting IndexedDB if initStore fails', async () => {
      await dbService.setItem('bno_tracker_documents_v1', {
        englishTest: {
          type: 'selt',
          level: 'B1',
          provider: 'Trinity College London',
          testName: 'GESE Grade 5 (Speaking & Listening)',
          status: 'passed',
          referenceNo: 'KEEP-ME',
        },
      })

      const absentsStore = useAbsentsStore()
      await absentsStore.initStore()
      const documentsStore = useDocumentsStore()

      const originalGet = globalThis.IDBObjectStore.prototype.get
      globalThis.IDBObjectStore.prototype.get = function patchedGet() {
        const req = {}
        queueMicrotask(() => {
          if (typeof req.onerror === 'function') {
            req.error = new Error('Simulated IDB read failure')
            req.onerror()
          }
        })
        return req
      }

      try {
        await assert.rejects(() => documentsStore.initStore(), /Simulated IDB read failure/)
        assert.strictEqual(documentsStore.isInitialized, false)

        documentsStore.updateEnglishTest({ notes: 'should not overwrite persisted storage' })
        await new Promise((r) => setTimeout(r, 20))
      } finally {
        globalThis.IDBObjectStore.prototype.get = originalGet
      }

      const persisted = await dbService.getItem('bno_tracker_documents_v1')
      assert.strictEqual(persisted.englishTest.referenceNo, 'KEEP-ME')
      assert.strictEqual(persisted.englishTest.notes, undefined)
    })

    it('centralizes provider and level SELT testName transitions in updateEnglishTest', async () => {
      const absentsStore = useAbsentsStore()
      const documentsStore = useDocumentsStore()
      await absentsStore.initStore()
      await documentsStore.initStore()

      absentsStore.setVisaStartDate('2023-06-01')
      await nextTick()
      assert.strictEqual(documentsStore.requiredEnglishLevel, 'B2')

      // Provider change under B2 resolves first B2 test for new provider
      documentsStore.updateEnglishTest({ provider: 'Pearson' })
      assert.strictEqual(documentsStore.englishTest.provider, 'Pearson')
      assert.strictEqual(documentsStore.englishTest.testName, 'PTE Academic UKVI (4 skills)')

      // Provider change under B1 resolves first B1 test for new provider
      documentsStore.updateEnglishTest({ level: 'B1' })
      documentsStore.updateEnglishTest({ provider: 'Trinity College London' })
      assert.strictEqual(
        documentsStore.englishTest.testName,
        'GESE Grade 5 (Speaking & Listening)',
      )

      // Level B1 -> B2 on Trinity resolves B1-only test to B2 catalog default
      documentsStore.updateEnglishTest({ level: 'B2' })
      assert.strictEqual(documentsStore.englishTest.testName, 'ISE II (4 skills)')

      // Level B2 -> B1 on IELTS with shared exam preserves shared exam
      documentsStore.updateEnglishTest({
        provider: 'IELTS SELT Consortium',
        testName: 'IELTS for UKVI (4 skills)',
      })
      documentsStore.updateEnglishTest({ level: 'B1' })
      assert.strictEqual(documentsStore.englishTest.testName, 'IELTS for UKVI (4 skills)')
    })

    it('resolves cross-level SELT testName on omitted level while preserving custom or shared exams', () => {
      const normalizedFromB1Only = normalizeEnglishTestRecord(
        {
          type: 'selt',
          provider: 'Trinity College London',
          testName: 'GESE Grade 5 (Speaking & Listening)',
          status: 'not_started',
        },
        'B2',
      )
      assert.strictEqual(normalizedFromB1Only.level, 'B2')
      assert.strictEqual(normalizedFromB1Only.testName, 'ISE II (4 skills)')

      const normalizedCustom = normalizeEnglishTestRecord(
        {
          type: 'selt',
          provider: 'Trinity College London',
          testName: 'Custom UKVI Exam',
          status: 'not_started',
        },
        'B2',
      )
      assert.strictEqual(normalizedCustom.level, 'B2')
      assert.strictEqual(normalizedCustom.testName, 'Custom UKVI Exam')

      const normalizedShared = normalizeEnglishTestRecord(
        {
          type: 'selt',
          provider: 'IELTS SELT Consortium',
          testName: 'IELTS for UKVI (4 skills)',
          status: 'not_started',
        },
        'B2',
      )
      assert.strictEqual(normalizedShared.level, 'B2')
      assert.strictEqual(normalizedShared.testName, 'IELTS for UKVI (4 skills)')

      const historicalPassed = normalizeEnglishTestRecord(
        {
          type: 'selt',
          level: 'B1',
          provider: 'Trinity College London',
          testName: 'ISE II (4 skills)',
          status: 'passed',
        },
        'B2',
      )
      assert.strictEqual(historicalPassed.level, 'B1')
      assert.strictEqual(historicalPassed.testName, 'ISE II (4 skills)')
    })
  })
})
