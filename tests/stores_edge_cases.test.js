import 'fake-indexeddb/auto'
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { stringify } from 'yaml'

import * as dbService from '../src/services/dbService.js'
import * as fileStorage from '../src/services/fileStorageService.js'
import * as profileService from '../src/services/profileService.js'
import { importBackup } from '../src/services/backupService.js'
import { useAbsentsStore } from '../src/stores/absents.js'
import { useDocumentsStore } from '../src/stores/documents.js'
import { useProfilesStore } from '../src/stores/profiles.js'
import { DOCUMENTS_STORAGE_KEY } from '../src/constants/storageKeys.js'
import { makeFile, ensureLocalStorage } from './helpers/fixtures.js'
import {
  getEnglishDisplayStatus,
  getRequiredEnglishLevelInfo,
  getSeltProviderInfo,
  getSeltTestOptions,
  getDefaultEnglishTest,
  normalizeEnglishTestRecord,
  isEnglishLevelMismatch,
  isEnglishRequirementMet,
  resolveSeltTestName,
  syncEnglishTestToRequiredLevel,
  applyEnglishTestPatch,
} from '../src/constants/english.js'

beforeEach(async () => {
  ensureLocalStorage()
  globalThis.localStorage.clear()
  if (typeof globalThis.window === 'undefined') {
    globalThis.window = { indexedDB: globalThis.indexedDB }
  }
  await dbService.clear()
  setActivePinia(createPinia())
})

// ── absents.js ────────────────────────────────────────────────────────────────
describe('absents store edge cases & immigration rules', () => {
  it('syncArrivalRecord creates, updates accurately even when sorting shifts index, removes, and guards edits/deletes', async () => {
    const store = useAbsentsStore()
    await store.initStore()

    store.setVisaAndArrivalDates({
      visaStartDate: '2022-06-01',
      ukArrivalDate: '2022-06-15',
    })
    await nextTick()

    const auto = store.absences.find((a) => a.id === 'auto_uk_arrival_record')
    assert.ok(auto)
    assert.strictEqual(auto.startDate, '2022-05-31')
    assert.strictEqual(auto.endDate, '2022-06-15')
    assert.strictEqual(store.totalDaysAbsent, 14)

    // Guard update/remove on auto-arrival record
    assert.throws(
      () => store.updateAbsence('auto_uk_arrival_record', { dest: 'hack' }),
      /automatically/i,
    )
    assert.throws(() => store.removeAbsence('auto_uk_arrival_record'), /automatically/i)

    // Add a later trip, then shift arrival forward so auto-arrival stays sorted correctly
    store.addAbsence({ startDate: '2022-07-01', endDate: '2022-07-11', dest: 'Trip' }) // 9 full days
    assert.strictEqual(store.totalDaysAbsent, 23)

    store.setUkArrivalDate('2022-06-21') // 20 full days
    await nextTick()
    assert.strictEqual(store.totalDaysAbsent, 29)

    // Clearing arrival removes auto-arrival record
    store.setUkArrivalDate('')
    await nextTick()
    assert.strictEqual(
      store.absences.some((a) => a.id === 'auto_uk_arrival_record'),
      false,
    )
    assert.strictEqual(store.totalDaysAbsent, 9)
  })

  it('overlapping absence records do not double-count in totalDaysAbsent or rolling rules', async () => {
    const store = useAbsentsStore()
    await store.initStore()
    store.setVisaStartDate('2022-01-01')
    store.addAbsence({ startDate: '2022-03-01', endDate: '2022-03-21', dest: 'Trip A' }) // Mar 2..20 = 19 days
    store.addAbsence({ startDate: '2022-03-10', endDate: '2022-03-31', dest: 'Trip B' }) // Mar 11..30 = 20 days
    // Union: Mar 2..30 = 29 days
    assert.strictEqual(store.totalDaysAbsent, 29)
    assert.strictEqual(store.max12MonthAbsence, 29)
  })

  it('evaluates ILR color boundaries, earliest 28-day date, visa expiry/extension, and validateAbsence', async () => {
    const store = useAbsentsStore()
    await store.initStore()
    assert.strictEqual(store.isVisaExpired, false)
    assert.strictEqual(store.effectiveVisaExpiryDate, '')
    assert.strictEqual(store.isVisaExtensionNeeded, false)

    store.setVisaStartDate('2024-02-29') // leap day
    assert.strictEqual(store.effectiveVisaExpiryDate, '2029-03-01') // JS rollover or 5yr calc
    assert.strictEqual(store.ruleStatusColor, 'success')

    // Boundary 149 -> success, 150 -> warning
    store.addAbsence({ startDate: '2024-04-01', endDate: '2024-08-29', dest: '149 days' })
    assert.strictEqual(store.max12MonthAbsence, 149)
    assert.strictEqual(store.ruleStatusColor, 'success')

    store.addAbsence({ startDate: '2024-08-29', endDate: '2024-09-01', dest: 'extra' })
    assert.ok(store.max12MonthAbsence >= 150)
    assert.strictEqual(store.ruleStatusColor, 'warning')

    // Validation errors
    assert.strictEqual(store.validateAbsence({ startDate: '', endDate: '2025-01-01' }).valid, false)
    assert.strictEqual(
      store.validateAbsence({ startDate: '2025-01-10', endDate: '2025-01-05' }).valid,
      false,
    )
    assert.match(
      store.validateAbsence({ startDate: '2023-01-01', endDate: '2023-01-10' }).error,
      /Visa Start/i,
    )
  })

  it('supports naturalisation with only ilrApprovedDate set and fallback queryAbsentDaysInRange', async () => {
    const store = useAbsentsStore()
    await store.initStore()
    store.setIlrApprovedDate('2030-06-01')
    assert.strictEqual(store.naturalizationTargetDate, '2031-06-01')
    assert.strictEqual(store.naturalizationWindowStartDate, '2026-06-01')

    // Fallback interval calc when segmentTree is null
    store.addAbsence({ startDate: '2027-01-01', endDate: '2027-01-11', dest: 'Fallback A' }) // Jan 2..10 = 9 days
    store.addAbsence({ startDate: '2027-01-10', endDate: '2027-01-21', dest: 'Fallback B' }) // Jan 11..20 = 10 days
    assert.strictEqual(store.queryAbsentDaysInRange('2027-01-01', '2027-01-31', true), 19)
    assert.strictEqual(store.queryAbsentDaysInRange('2027-01-20', '2027-01-05'), 0)
  })

  it('imports legacy YAML aliases and infers dates/dest from stops', async () => {
    const store = useAbsentsStore()
    await store.initStore()
    const legacy = {
      visaDate: '2022-03-01',
      arrival_date: '2022-03-10',
      ilr_date: '2027-03-01',
      records: [
        {
          id: 'leg1',
          stops: [
            { date: '2023-01-01', dest: 'HK' },
            { date: '2023-01-10', dest: 'Japan' },
          ],
        },
        null,
      ],
    }
    store.importYAML(legacy)
    assert.strictEqual(store.visaStartDate, '2022-03-01')
    assert.strictEqual(store.ukArrivalDate, '2022-03-10')
    assert.strictEqual(store.ilrApprovedDate, '2027-03-01')
    const rec = store.absences.find((a) => a.id === 'leg1')
    assert.ok(rec)
    assert.strictEqual(rec.dest, 'HK ➔ Japan')
  })
})

// ── documents.js ──────────────────────────────────────────────────────────────
describe('documents store edge cases', () => {
  it('handles Life in UK, NI auto-promotion/demotion, checklist updates, and overallReadinessPercent', async () => {
    const docs = useDocumentsStore()
    await docs.initStore()
    assert.strictEqual(docs.isLifeInUkPassed, false)
    assert.strictEqual(docs.overallReadinessPercent, 0)

    docs.updateLifeInUk({ status: 'passed', referenceNo: 'LITUK123' })
    assert.strictEqual(docs.isLifeInUkPassed, true)

    // NI promotion and demotion
    docs.updateNationalInsurance({ number: 'qq123456a', status: 'applied' })
    assert.strictEqual(docs.nationalInsurance.number, 'QQ 12 34 56 A')
    assert.strictEqual(docs.nationalInsurance.status, 'received')

    docs.updateNationalInsurance({ number: '' })
    assert.strictEqual(docs.nationalInsurance.status, 'not_applied')

    docs.updateNationalInsurance({ number: '', status: 'applied' })
    assert.strictEqual(docs.nationalInsurance.status, 'applied')

    // Checklist custom item + update + invalid year no-op
    docs.addCustomDocumentItem(1, { title: 'My Custom Doc' })
    const added = docs.residenceChecklist[1].find((i) => i.title === 'My Custom Doc')
    assert.ok(added)
    assert.strictEqual(added.category, 'Custom Evidence')
    docs.updateDocumentItem(1, added.id, { status: 'verified' })
    docs.updateDocumentItem(99, added.id, { status: 'pending' }) // no-op

    assert.ok(docs.residenceStats.overallPercent > 0)
    assert.ok(docs.overallReadinessPercent > 0)

    await docs.deleteDocumentItem(99, 'missing') // no-op
    await docs.deleteDocumentItem(1, added.id)
  })

  it('handles moveFile, renameFile, updateFileNotes, getFullFileRecord, and uploadFile guards', async () => {
    const docs = useDocumentsStore()
    await docs.initStore()

    const f1 = await docs.uploadFile(makeFile('alpha', 'a.pdf'), 'year_1')
    await docs.uploadFile(makeFile('beta', 'b.pdf'), 'year_1')

    await docs.moveFile(f1.id, 'bad_folder')
    assert.strictEqual(docs.uploadedFiles.find((f) => f.id === f1.id).folderId, 'other')

    await assert.rejects(() => docs.renameFile(f1.id, 'b.pdf'), /already exists|duplicate/i)
    await docs.renameFile(f1.id, 'renamed.pdf')
    assert.strictEqual(docs.uploadedFiles.find((f) => f.id === f1.id).name, 'renamed.pdf')

    await docs.updateFileNotes(f1.id, 'Important tax bill')
    assert.strictEqual(docs.uploadedFiles.find((f) => f.id === f1.id).notes, 'Important tax bill')

    const persistedDocs = await dbService.getItem(DOCUMENTS_STORAGE_KEY)
    const persistedFile = persistedDocs?.vaultFiles?.find((f) => f.id === f1.id)
    assert.ok(persistedFile)
    assert.strictEqual(persistedFile.folderId, 'other')
    assert.strictEqual(persistedFile.name, 'renamed.pdf')
    assert.strictEqual(persistedFile.notes, 'Important tax bill')

    assert.strictEqual(docs.totalFileStorageBytes, 9) // 'alpha' (5) + 'beta' (4)
    assert.strictEqual(docs.fileCountByFolder.other, 1)

    const full = await docs.getFullFileRecord(f1.id)
    assert.ok(full && full.data)
    await fileStorage.deleteFile(f1.id)
    assert.strictEqual(await docs.getFullFileRecord(f1.id), null)

    // 0-byte upload rejected
    await assert.rejects(() => docs.uploadFile(makeFile(new Uint8Array(0), 'empty.pdf'), 'other'))
    // importData(null) returns false
    assert.strictEqual(docs.importData(null), false)
    // snake_case legacy importData
    assert.strictEqual(
      docs.importData({
        lifeInUk: { status: 'passed', test_date: '2025-01-01' },
        addresses: [
          { start_date: '2022-01-01', address_line_1: '10 Downing St', housing_status: 'owned' },
        ],
      }),
      true,
    )
    assert.strictEqual(docs.addressHistory[0].housingStatus, 'owned')
  })
})

// ── profiles.js & profileService edge cases ───────────────────────────────────
describe('profiles store & profileService edge cases', () => {
  it('deleteProfile returns false for non-existent ID and GCs exclusive blobs of deleted active profile', async () => {
    const profiles = useProfilesStore()
    const docs = useDocumentsStore()
    await profiles.initStore()
    await docs.initStore()

    const mainId = profiles.activeProfileId
    const p2 = await profiles.createProfile('   ', '#112233') // whitespace fallback name
    assert.match(p2.name, /^Profile /)

    const excl = await docs.uploadFile(makeFile('only p2', 'p2.pdf'), 'other')
    const resMissing = await profileService.deleteProfile('does_not_exist')
    assert.strictEqual(resMissing.success, false)

    // Delete active p2 -> switches to mainId and GCs exclusive blob
    const deleted = await profiles.deleteProfile(p2.id)
    assert.strictEqual(deleted, true)
    assert.strictEqual(profiles.activeProfileId, mainId)
    assert.strictEqual(await fileStorage.hasBlob(excl.id), false)
  })

  it('covers useProfilesStore activeProfile, updateProfile, duplicateProfile, copyAbsence, and sync', async () => {
    const profiles = useProfilesStore()
    await profiles.initStore()
    const mainId = profiles.activeProfileId
    assert.strictEqual(profiles.activeProfile.id, mainId)

    await profiles.updateProfile(mainId, { name: 'Primary Holder' })
    assert.strictEqual(profiles.activeProfile.name, 'Primary Holder')

    const dup = await profiles.duplicateProfile(mainId)
    assert.ok(dup)
    assert.strictEqual(await profiles.switchProfile(dup.id), true) // already active short-circuit
    assert.strictEqual(await profiles.switchProfile('nonexistent'), false)

    assert.deepStrictEqual(profiles.getProfilesSharingDocument(''), [])
    assert.deepStrictEqual(profiles.getProfilesSharingDocument('unknown_id'), [])

    const copied = await profiles.copyAbsenceToProfile(
      { id: 'trip_c1', startDate: '2024-01-01', endDate: '2024-01-05', dest: 'Spain' },
      mainId,
    )
    assert.strictEqual(copied.success, true)

    const synced = await profiles.syncUpdatedAbsenceAcrossProfiles({
      id: 'trip_c1',
      startDate: '2024-01-01',
      endDate: '2024-01-08',
      dest: 'Spain Extended',
    })
    assert.strictEqual(synced.success, true)
  })
})

// ── english.js ────────────────────────────────────────────────────────────────
describe('english.js remaining helpers & leap-day boundary', () => {
  it('covers getEnglishDisplayStatus, leap-day 2028-02-29, normalization, and patch helpers', () => {
    assert.strictEqual(getEnglishDisplayStatus(null, false).textKey, 'document.status_not_started')
    assert.strictEqual(getEnglishDisplayStatus(null, true).color, 'warning')
    assert.strictEqual(
      getEnglishDisplayStatus({ type: 'selt', level: 'B1', status: 'not_started' }, false).textKey,
      'document.status_not_started',
    )
    assert.strictEqual(
      getEnglishDisplayStatus({ type: 'exempt', status: 'not_started' }, false).textKey,
      'document.type_exempt',
    )
    assert.strictEqual(
      getEnglishDisplayStatus({ type: 'selt', level: 'B1', status: 'passed' }, true).color,
      'warning',
    )

    // Leap-day cutoff boundary
    const leapBefore = getRequiredEnglishLevelInfo({ ilrApprovedDate: '2028-02-29' })
    assert.strictEqual(leapBefore.requiredLevel, 'B1')
    const cutoff = getRequiredEnglishLevelInfo({ ilrApprovedDate: '2028-03-01' })
    assert.strictEqual(cutoff.requiredLevel, 'B2')
    const transitionLeap = getRequiredEnglishLevelInfo({
      earliestApplicationDate: '2028-02-29',
      targetDate: '2028-03-28',
    })
    assert.strictEqual(transitionLeap.requiredLevel, 'B1')
    assert.strictEqual(transitionLeap.isTransitionWindow, true)

    assert.strictEqual(getSeltProviderInfo(null).id, 'Other')
    assert.deepStrictEqual(getSeltTestOptions('UnknownProvider', 'INVALID'), ['Other'])
    assert.strictEqual(getDefaultEnglishTest('INVALID').level, 'B1')

    const norm = normalizeEnglishTestRecord(
      { type: 'selt', status: 'scheduled', provider: '' },
      'B2',
    )
    assert.strictEqual(norm.level, 'B1')
    assert.strictEqual(norm.provider, 'Trinity College London')

    assert.strictEqual(isEnglishLevelMismatch(null, 'B2'), false)
    assert.strictEqual(
      isEnglishRequirementMet({ type: 'selt', level: 'B1', status: 'passed' }, 'B2'),
      false,
    )
    assert.strictEqual(resolveSeltTestName('Trinity College London', 'B2', 'Other'), 'Other')

    const already = getDefaultEnglishTest('B2')
    assert.strictEqual(syncEnglishTestToRequiredLevel(already, 'B2'), already)

    const patched = applyEnglishTestPatch(
      {
        type: 'selt',
        level: 'B1',
        provider: 'Trinity College London',
        testName: 'Other',
        status: 'not_started',
      },
      { testName: 'Custom Exam' },
      'B2',
    )
    assert.strictEqual(patched.testName, 'Custom Exam')
  })
})

// ── Additional branch & edge-case coverage ────────────────────────────────────
describe('additional store & service branch coverage', () => {
  it('absents: invalid visaStartDate fallback, isAbsentDay, peak info, query bounds, validation, watchers', async () => {
    const store = useAbsentsStore()
    await store.initStore()

    // Empty / neither date set
    assert.strictEqual(store.ilrQualifyingPeriod.targetDate, '')
    assert.strictEqual(store.naturalizationQualifyingPeriod.targetDate, '')
    assert.strictEqual(store.isAbsentDay(null), false)
    assert.strictEqual(store.isAbsentDay(new Date('invalid')), false)

    // Invalid visaStartDate resets segmentTree to null
    store.setVisaStartDate('not-a-date')
    assert.strictEqual(store.segmentTree, null)

    // Normal visa start far in the past -> isEarliestIlrDateTodayOrPast === true
    store.setVisaStartDate('2020-01-01')
    store.setUkArrivalDate('2020-01-10')
    await nextTick()
    assert.strictEqual(store.isEarliestIlrDateTodayOrPast, true)

    store.addAbsence({ startDate: '2021-03-01', endDate: '2021-03-11', dest: 'Spring' })
    assert.ok(store.max12MonthAbsenceInfo.peakStartDate)
    assert.ok(store.max12MonthAbsenceInfo.peakEndDate)

    // Single-day queryPoint fast path and out-of-tree bounds
    assert.strictEqual(store.queryAbsentDaysInRange('2021-03-05', '2021-03-05'), 1)
    assert.strictEqual(
      store.queryAbsentDaysInRange('2019-01-01', '2021-03-11'),
      store.totalDaysAbsent,
    )
    assert.strictEqual(store.queryAbsentDaysInRange('2021-03-01', '2060-01-01'), 9)

    // validateAbsence rejects startDate < ukArrivalDate; updateAbsence throws on invalid; removeAbsence no-op
    assert.strictEqual(
      store.validateAbsence({ startDate: '2020-01-05', endDate: '2020-01-08' }).valid,
      false,
    )
    assert.throws(() =>
      store.updateAbsence(store.absences[1].id, { startDate: '2025-05-10', endDate: '2025-05-01' }),
    )
    store.removeAbsence('nonexistent_id')

    // Clearing key dates triggers removeItem in watchers
    store.setIlrApprovedDate('2026-01-01')
    await nextTick()
    store.setIlrApprovedDate('')
    store.setVisaExpiryDate('2026-01-01')
    await nextTick()
    store.setVisaExpiryDate('')
    store.setVisaStartDate('')
    await nextTick()
    assert.strictEqual(await dbService.getItem('bno_ilr_approved_date'), null)
  })

  it('documents: NI notes-only, isCurrent unsetting, autoPromoteChecklistStatuses, upload guards, missing IDs', async () => {
    const docs = useDocumentsStore()
    await docs.initStore()

    // NI notes-only update when number is already set
    docs.updateNationalInsurance({ number: 'QQ123456A' })
    docs.updateNationalInsurance({ notes: 'Letter filed' })
    assert.strictEqual(docs.nationalInsurance.notes, 'Letter filed')

    // isCurrent unsets prior current address and clears endDate
    const a1 = docs.addAddress({
      addressLine1: '1 Old St',
      startDate: '2022-01-01',
      isCurrent: true,
    })
    const a2 = docs.addAddress({
      addressLine1: '2 New St',
      startDate: '2024-01-01',
      endDate: '2025-01-01',
      isCurrent: true,
    })
    assert.strictEqual(docs.addressHistory.find((a) => a.id === a1.id).isCurrent, false)
    assert.strictEqual(docs.addressHistory.find((a) => a.id === a2.id).endDate, '')

    // autoPromoteChecklistStatuses preserves existing dateCollected and never downgrades verified
    const y1Item = docs.residenceChecklist[1][0]
    docs.updateDocumentItem(1, y1Item.id, { status: 'verified', dateCollected: '2023-05-01' })
    await docs.uploadFile(makeFile('proof bytes', 'proof.pdf'), 'year_1', {
      linkedYear: 1,
      linkedItemId: y1Item.id,
    })
    const after = docs.residenceChecklist[1].find((i) => i.id === y1Item.id)
    assert.strictEqual(after.status, 'verified')
    assert.strictEqual(after.dateCollected, '2023-05-01')

    // Unknown folderId counted in fileCountByFolder
    const uploaded = docs.uploadedFiles[0]
    docs.uploadedFiles.push({ ...uploaded, id: 'extra_unknown', folderId: 'weird_folder' })
    assert.strictEqual(docs.fileCountByFolder.weird_folder, 1)

    // Oversize upload rejected
    const huge = new Uint8Array(10 * 1024 * 1024 + 1)
    await assert.rejects(() => docs.uploadFile(makeFile(huge, 'huge.pdf'), 'other'))

    // isHydrating guard after prepareReload()
    docs.prepareReload()
    await assert.rejects(() => docs.uploadFile(makeFile('abc', 'blocked.pdf'), 'other'))
    await docs.initStore()
  })

  it('profileService & useProfilesStore: snapshot/restore, dangling activeId, inactive dup, sharing edges', async () => {
    const profiles = useProfilesStore()
    await profiles.initStore()
    const p1 = profiles.activeProfileId
    const p2Meta = await profiles.createProfile('Spouse', '#E91E63')

    // Snapshot & restore null/partial
    const snap = await profileService.snapshotActivePayload()
    assert.ok(snap)
    await profileService.restoreActivePayload(null)

    // Dangling activeId heals to metaList[0].id
    await dbService.setItem('bno_active_profile_id', 'ghost_id')
    const healed = await profileService.initProfiles()
    assert.strictEqual(healed.activeId, p1)

    // Missing updateProfileMeta / duplicateProfile / shareDocumentToProfiles / syncSharedAbsenceProfiles
    const unchanged = await profileService.updateProfileMeta('missing', { name: 'Nope' })
    assert.strictEqual(unchanged.length, 2)
    assert.strictEqual(await profileService.duplicateProfile('missing'), null)
    assert.strictEqual(
      (await profileService.shareDocumentToProfiles(null, [p2Meta.id])).success,
      false,
    )
    assert.strictEqual(
      (await profileService.syncSharedAbsenceProfiles(null, [p2Meta.id])).success,
      false,
    )

    // Duplicate inactive profile (deep-clone isolation)
    await profileService.switchProfile(p1)
    const dupInactive = await profileService.duplicateProfile(p2Meta.id)
    assert.ok(dupInactive && dupInactive.id !== p2Meta.id)

    // Delete last-profile guard on store after deleting extras
    await profiles.initStore()
    await profiles.deleteProfile(dupInactive.id)
    await profiles.deleteProfile(p2Meta.id)
    assert.strictEqual(await profiles.deleteProfile(profiles.activeProfileId), false)

    // copyAbsenceToProfiles with array
    const resArr = await profiles.copyAbsenceToProfiles(
      { id: 'arr_1', startDate: '2024-01-01', endDate: '2024-01-05', dest: 'Italy' },
      [profiles.activeProfileId],
    )
    assert.strictEqual(resArr.success, true)
  })

  it('absents.clearAbsences restores isInitialized on removeItem failure and respects concurrent prepareReload', async () => {
    const store = useAbsentsStore()
    await store.initStore()
    store.setVisaStartDate('2022-01-01')
    await nextTick()
    assert.strictEqual(store.isInitialized, true)

    const db = await dbService.getDB()
    const origTx = db.transaction.bind(db)
    db.transaction = () => {
      throw new Error('simulated remove failure')
    }
    try {
      await assert.rejects(() => store.clearAbsences(), /simulated remove failure/)
      assert.strictEqual(store.isInitialized, true)
    } finally {
      db.transaction = origTx
    }

    // Concurrent prepareReload() during clearAbsences prevents re-enabling isInitialized
    const finishTxList = []
    db.transaction = () => {
      const tx = {
        error: null,
        onabort: null,
        onerror: null,
        oncomplete: null,
        abort() {},
        objectStore: () => ({
          delete: () => {
            const req = { error: null, onerror: null, onsuccess: null }
            finishTxList.push(() => tx.oncomplete && tx.oncomplete())
            return req
          },
        }),
      }
      return tx
    }
    try {
      const clearPromise = store.clearAbsences()
      await nextTick()
      store.prepareReload()
      while (finishTxList.length < 5) {
        await new Promise((r) => queueMicrotask(r))
      }
      finishTxList.forEach((fn) => fn())
      await clearPromise
      assert.strictEqual(store.isInitialized, false)
    } finally {
      db.transaction = origTx
    }
  })

  it('documents rollback suppresses duplicate failing watcher persistence write', async () => {
    const docs = useDocumentsStore()
    await docs.initStore()
    const addr = docs.addAddress({ addressLine1: '99 Test Rd', startDate: '2023-01-01' })
    await nextTick()

    const db = await dbService.getDB()
    const origTx = db.transaction.bind(db)
    let txCalls = 0
    db.transaction = () => {
      txCalls++
      throw new Error('disk full')
    }
    try {
      await assert.rejects(() => docs.deleteAddress(addr.id), /disk full/)
      assert.strictEqual(txCalls, 1)
      await nextTick()
      await new Promise((r) => queueMicrotask(r))
      assert.strictEqual(txCalls, 1)
      assert.ok(docs.addressHistory.some((a) => a.id === addr.id))
    } finally {
      db.transaction = origTx
    }
  })

  it('documents uploadFile, linkFileToChecklist, importDataWithVault, and resetAll suppress duplicate app_state writes on failure', async () => {
    const docs = useDocumentsStore()
    await docs.initStore()
    const existing = await docs.uploadFile(makeFile('keep me', 'keep.pdf'), 'year_1')
    const y1Item = docs.residenceChecklist[1][0]
    await nextTick()

    const db = await dbService.getDB()
    const origTx = db.transaction.bind(db)
    const failAppStateOnly = () => {
      let appStateWrites = 0
      db.transaction = (storeNames, mode) => {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames]
        if (names.length === 1 && names[0] === dbService.STORE_NAME && mode === 'readwrite') {
          appStateWrites++
          throw new Error('disk full')
        }
        return origTx(storeNames, mode)
      }
      return () => appStateWrites
    }

    try {
      // uploadFile with checklist auto-promotion
      let getWrites = failAppStateOnly()
      await assert.rejects(
        () =>
          docs.uploadFile(makeFile('new bytes', 'new.pdf'), 'year_1', {
            linkedYear: 1,
            linkedItemId: y1Item.id,
          }),
        /disk full/,
      )
      await nextTick()
      await new Promise((r) => queueMicrotask(r))
      assert.strictEqual(getWrites(), 1)
      assert.strictEqual(docs.uploadedFiles.length, 1)
      assert.strictEqual(docs.residenceChecklist[1][0].status, 'pending')

      // linkFileToChecklist with checklist auto-promotion
      getWrites = failAppStateOnly()
      await assert.rejects(() => docs.linkFileToChecklist(existing.id, 1, y1Item.id), /disk full/)
      await nextTick()
      await new Promise((r) => queueMicrotask(r))
      assert.strictEqual(getWrites(), 1)
      assert.strictEqual(docs.uploadedFiles[0].linkedItemId, null)
      assert.strictEqual(docs.residenceChecklist[1][0].status, 'pending')

      // importDataWithVault
      getWrites = failAppStateOnly()
      await assert.rejects(
        () =>
          docs.importDataWithVault({ lifeInUk: { status: 'passed', testDate: '2025-02-01' } }, [
            { id: existing.id, name: 'imported.pdf', folderId: 'other', size: 7 },
          ]),
        /disk full/,
      )
      await nextTick()
      await new Promise((r) => queueMicrotask(r))
      assert.strictEqual(getWrites(), 1)
      assert.strictEqual(docs.lifeInUk.status, 'not_started')
      assert.strictEqual(docs.uploadedFiles[0].name, 'keep.pdf')

      // resetAll
      getWrites = failAppStateOnly()
      await assert.rejects(() => docs.resetAll(), /disk full/)
      await nextTick()
      await new Promise((r) => queueMicrotask(r))
      assert.strictEqual(getWrites(), 1)
      assert.strictEqual(docs.uploadedFiles.length, 1)
      assert.strictEqual(docs.uploadedFiles[0].id, existing.id)
    } finally {
      db.transaction = origTx
    }
  })

  it('documents does not suppress unrelated watched edits during in-flight saveToStorage()', async () => {
    const docs = useDocumentsStore()
    await docs.initStore()
    const addr = docs.addAddress({ addressLine1: '10 Concurrent St', startDate: '2023-01-01' })
    await nextTick()

    const db = await dbService.getDB()
    const origTx = db.transaction.bind(db)
    let writeCalls = 0
    let releaseFirstWrite
    db.transaction = (storeNames, mode) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames]
      if (names.length === 1 && names[0] === dbService.STORE_NAME && mode === 'readwrite') {
        writeCalls++
        if (writeCalls === 1) {
          const tx = {
            error: null,
            onabort: null,
            onerror: null,
            oncomplete: null,
            abort() {},
            objectStore: () => ({
              put: () => {
                const req = { error: null, onerror: null, onsuccess: null }
                releaseFirstWrite = () => tx.oncomplete && tx.oncomplete()
                return req
              },
            }),
          }
          return tx
        }
      }
      return origTx(storeNames, mode)
    }

    try {
      const deletePromise = docs.deleteAddress(addr.id)
      // Wait for deleteAddress mutation flush + getDB() microtask so saveToStorage() is now in flight
      await nextTick()
      await new Promise((r) => setTimeout(r, 10))
      assert.strictEqual(writeCalls, 1)

      // Unrelated edit while saveToStorage() is in flight MUST trigger its own watcher write
      docs.updateLifeInUk({ notes: 'concurrent edit' })
      await nextTick()
      await new Promise((r) => setTimeout(r, 10))
      assert.strictEqual(writeCalls, 2)

      releaseFirstWrite()
      await deletePromise
    } finally {
      db.transaction = origTx
    }
  })

  it('importBackup with { persist: false } performs exactly 1 write when caller awaits saveToStorage()', async () => {
    const absents = useAbsentsStore()
    const docs = useDocumentsStore()
    await absents.initStore()
    await docs.initStore()

    const db = await dbService.getDB()
    const origTx = db.transaction.bind(db)
    let docWrites = 0
    db.transaction = (storeNames, mode) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames]
      if (names.length === 1 && names[0] === dbService.STORE_NAME && mode === 'readwrite') {
        const realTx = origTx(storeNames, mode)
        const realStore = realTx.objectStore.bind(realTx)
        realTx.objectStore = (name) => {
          const s = realStore(name)
          const realPut = s.put.bind(s)
          s.put = (entry) => {
            if (entry && entry.key === DOCUMENTS_STORAGE_KEY) {
              docWrites++
            }
            return realPut(entry)
          }
          return s
        }
        return realTx
      }
      return origTx(storeNames, mode)
    }

    try {
      const yaml = stringify({
        version: '1.0',
        visa_start_date: '2022-05-01',
        absences: [],
        documents: {
          lifeInUk: {
            status: 'passed',
            testDate: '2025-01-10',
            urn: 'U1',
            testCenter: 'London',
            notes: '',
          },
        },
      })
      const res = importBackup(yaml, absents, docs, { persist: false })
      assert.strictEqual(res.docsImported, true)
      await docs.saveToStorage()
      await nextTick()
      await new Promise((r) => queueMicrotask(r))
      assert.strictEqual(docWrites, 1)
    } finally {
      db.transaction = origTx
    }
  })

  it('absents keeps lastPersistenceError when a different key succeeds after a failure', async () => {
    const store = useAbsentsStore()
    await store.initStore()

    const db = await dbService.getDB()
    const origTx = db.transaction.bind(db)
    let failVisaStart = true
    db.transaction = (storeNames, mode) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames]
      if (names.length === 1 && names[0] === dbService.STORE_NAME && mode === 'readwrite') {
        const realTx = origTx(storeNames, mode)
        const realStore = realTx.objectStore.bind(realTx)
        realTx.objectStore = (name) => {
          const s = realStore(name)
          const realPut = s.put.bind(s)
          s.put = (entry) => {
            if (failVisaStart && entry && entry.key === 'bno_visa_start_date') {
              throw new Error('visa key write failed')
            }
            return realPut(entry)
          }
          return s
        }
        return realTx
      }
      return origTx(storeNames, mode)
    }

    try {
      store.setVisaStartDate('2023-01-01')
      await nextTick()
      await new Promise((r) => setTimeout(r, 20))
      assert.ok(store.lastPersistenceError)

      // Different key succeeding must NOT clear the error for bno_visa_start_date
      store.setVisaExpiryDate('2028-01-01')
      await nextTick()
      await new Promise((r) => setTimeout(r, 20))
      assert.ok(store.lastPersistenceError)

      // Same failing key succeeding clears the error
      failVisaStart = false
      store.setVisaStartDate('2023-01-02')
      await nextTick()
      await new Promise((r) => setTimeout(r, 20))
      assert.strictEqual(store.lastPersistenceError, null)
    } finally {
      db.transaction = origTx
    }
  })
})
