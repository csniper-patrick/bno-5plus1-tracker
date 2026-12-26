import fs from 'node:fs'
import path from 'node:path'
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis
}
import 'fake-indexeddb/auto'
import { setActivePinia, createPinia } from 'pinia'

import { useAbsentsStore } from '../src/stores/absents.js'
import { useDocumentsStore, sanitizeResidenceChecklist } from '../src/stores/documents.js'
import { exportFullBackup, importBackup } from '../src/services/backupService.js'
import { calculateDays, getMaxSegmentTreeReturnDate } from '../src/utils/date.js'
import * as dbService from '../src/services/dbService.js'
import en from '../src/locales/en.js'
import zhHK from '../src/locales/zh-HK.js'

describe('Component Logic & Reference Links Filtering', () => {
  const sampleLinks = [
    {
      id: 'bno-visa-extend',
      title: 'BNO Visa: Extend Your Visa (30 Months or 5 Years)',
      category: 'Visa Extension',
      url: 'https://www.gov.uk/british-national-overseas-bno-visa/extend-your-visa',
      isOfficial: true,
      description: 'Official UK Government guide and application portal for extending your BNO visa.',
      highlights: ['Apply online before current visa expires'],
    },
    {
      id: 'gitlab-repository',
      title: 'BNO 5+1 Tracker GitLab Repository',
      category: 'Tools & Source',
      url: 'https://gitlab.com/CSniper/bno-5plus1-tracker',
      isOfficial: false,
      description: 'Open-source repository for this BNO 5+1 Tracker web application.',
      highlights: ['Open-source web application for BNO visa holders'],
    },
  ]

  function filterLinks(links, searchQuery = '', selectedCategory = 'All', selectedSourceType = 'All') {
    return links.filter((link) => {
      const matchesCategory = selectedCategory === 'All' || link.category === selectedCategory
      const matchesSourceType =
        selectedSourceType === 'All' ||
        (selectedSourceType === 'Official' && link.isOfficial) ||
        (selectedSourceType === '3rd Party' && !link.isOfficial)

      const query = searchQuery.trim().toLowerCase()
      if (!query) return matchesCategory && matchesSourceType

      const matchesTitle = link.title.toLowerCase().includes(query)
      const matchesDesc = link.description.toLowerCase().includes(query)
      const matchesHighlights = link.highlights.some((h) => String(h).toLowerCase().includes(query))

      return matchesCategory && matchesSourceType && (matchesTitle || matchesDesc || matchesHighlights)
    })
  }

  it('should filter links by category correctly', () => {
    const filtered = filterLinks(sampleLinks, '', 'Visa Extension', 'All')
    assert.strictEqual(filtered.length, 1)
    assert.strictEqual(filtered[0].id, 'bno-visa-extend')
  })

  it('should filter links by source type correctly', () => {
    const officialOnly = filterLinks(sampleLinks, '', 'All', 'Official')
    assert.strictEqual(officialOnly.length, 1)
    assert.strictEqual(officialOnly[0].id, 'bno-visa-extend')

    const thirdPartyOnly = filterLinks(sampleLinks, '', 'All', '3rd Party')
    assert.strictEqual(thirdPartyOnly.length, 1)
    assert.strictEqual(thirdPartyOnly[0].id, 'gitlab-repository')
  })

  it('should filter links by search query matching title or description', () => {
    const filtered = filterLinks(sampleLinks, 'open-source', 'All', 'All')
    assert.strictEqual(filtered.length, 1)
    assert.strictEqual(filtered[0].id, 'gitlab-repository')
  })
})

describe('Absence Form & Validation Utilities', () => {
  it('should calculate form days absent for standard departure and return dates', () => {
    const startDate = '2024-03-01'
    const endDate = '2024-03-10'
    const days = calculateDays(startDate, endDate)
    assert.strictEqual(days, 8)
  })

  it('should compute segment tree max limit accurately', () => {
    const visaStartDate = '2021-06-15'
    const maxReturn = getMaxSegmentTreeReturnDate(visaStartDate)
    assert.strictEqual(maxReturn, '2043-11-19')
  })
})

describe('Absence Record Table Sorting Logic', () => {
  const records = [
    { id: '1', startDate: '2023-05-01', endDate: '2023-05-15', dest: 'Japan' }, // 13 days
    { id: '2', startDate: '2022-01-10', endDate: '2022-01-15', dest: 'France' }, // 4 days
    { id: '3', startDate: '2024-02-01', endDate: '2024-02-25', dest: 'Canada' }, // 23 days
  ]

  function sortDisplayAbsences(list, field = 'startDate', order = 'asc') {
    const isAsc = order === 'asc'
    return [...list].sort((a, b) => {
      if (field === 'startDate') {
        const valA = a.startDate || ''
        const valB = b.startDate || ''
        const cmp = valA.localeCompare(valB)
        if (cmp !== 0) return isAsc ? cmp : -cmp
        return (a.endDate || '').localeCompare(b.endDate || '')
      } else if (field === 'days') {
        const valA = calculateDays(a.startDate, a.endDate)
        const valB = calculateDays(b.startDate, b.endDate)
        const cmp = isAsc ? valA - valB : valB - valA
        if (cmp !== 0) return cmp
        return (a.startDate || '').localeCompare(b.startDate || '')
      }
      return 0
    })
  }

  it('should sort by departure date (timeline) by default in ascending order', () => {
    const sorted = sortDisplayAbsences(records, 'startDate', 'asc')
    assert.deepStrictEqual(
      sorted.map((r) => r.id),
      ['2', '1', '3'],
    )
  })

  it('should sort by absence days correctly', () => {
    const sortedAsc = sortDisplayAbsences(records, 'days', 'asc')
    assert.deepStrictEqual(
      sortedAsc.map((r) => r.id),
      ['2', '1', '3'],
    )

    const sortedDesc = sortDisplayAbsences(records, 'days', 'desc')
    assert.deepStrictEqual(
      sortedDesc.map((r) => r.id),
      ['3', '1', '2'],
    )
  })
})

describe('End-to-End User Flow 1: Absence Tracking & Rolling Rule Compliance', () => {
  let absentsStore

  beforeEach(async () => {
    await dbService.clear()
    setActivePinia(createPinia())
    absentsStore = useAbsentsStore()
    await absentsStore.initStore()
    absentsStore.clearAbsences()
  })

  it('should execute end-to-end flow: setup key dates, add multi-stop trip, query dates, and backup', async () => {
    // 1. Setup Key Visa & Arrival Dates
    absentsStore.setVisaAndArrivalDates({
      visaStartDate: '2021-06-01',
      visaExpiryDate: '2026-06-01',
      ukArrivalDate: '2021-06-15',
    })

    assert.strictEqual(absentsStore.visaStartDate, '2021-06-01')
    assert.strictEqual(absentsStore.ukArrivalDate, '2021-06-15')
    assert.strictEqual(absentsStore.earliestIlrApplicationDate, '2026-05-04')

    // 2. Add Absence Trips (including a multi-stop trip)
    absentsStore.addAbsence({
      startDate: '2022-07-01',
      endDate: '2022-07-20',
      dest: 'France ➔ Spain',
      stops: [
        { date: '2022-07-01', dest: 'France' },
        { date: '2022-07-10', dest: 'Spain' },
        { date: '2022-07-20', dest: '' },
      ],
    })

    absentsStore.addAbsence({
      startDate: '2023-08-10',
      endDate: '2023-08-25',
      dest: 'Japan',
    })

    const userTrips = absentsStore.absences.filter((a) => !a.isAutoArrival)
    assert.strictEqual(userTrips.length, 2)

    // 3. Query absent days in custom date range
    const daysIn2022 = absentsStore.queryAbsentDaysInRange('2022-01-01', '2022-12-31')
    assert.strictEqual(daysIn2022, 18) // 1st to 20th July -> 18 full days spent abroad

    // 4. Verify Rule Compliance Status
    assert.strictEqual(absentsStore.max12MonthAbsence <= 180, true)
    assert.strictEqual(absentsStore.ruleStatusColor, 'success')

    // 5. Export YAML backup & verify restore
    const yamlExport = absentsStore.exportYAML()
    absentsStore.clearAbsences()

    const importResult = absentsStore.importYAML(yamlExport)
    assert.strictEqual(importResult.count >= 2, true)
    assert.strictEqual(absentsStore.visaStartDate, '2021-06-01')
  })
})

describe('End-to-End User Flow 2: Document Vault, Address Log & Backup Restores', () => {
  let absentsStore
  let documentsStore

  beforeEach(async () => {
    await dbService.clear()
    setActivePinia(createPinia())
    absentsStore = useAbsentsStore()
    documentsStore = useDocumentsStore()
    await absentsStore.initStore()
    await documentsStore.initStore()
    absentsStore.clearAbsences()
    await documentsStore.resetAll()
  })

  it('should execute end-to-end flow: log address, update qualifications, add custom evidence, export & import backup package', async () => {
    // 1. Log Address Entry
    documentsStore.addAddress({
      addressLine1: '10 Downing Street',
      city: 'London',
      postcode: 'SW1A 2AA',
      startDate: '2021-06-15',
      isCurrent: true,
      housingStatus: 'rented',
    })

    await new Promise((r) => setTimeout(r, 50))
    assert.strictEqual(documentsStore.addressHistory.length, 1)

    // 2. Update Qualifications
    documentsStore.updateLifeInUk({
      status: 'passed',
      testDate: '2024-05-10',
      urn: 'LITUK-99887766',
    })

    documentsStore.updateEnglishTest({
      type: 'b1_selt',
      provider: 'Trinity College London',
      status: 'passed',
      referenceNo: 'TCL-12345678',
    })

    assert.strictEqual(documentsStore.lifeInUk.status, 'passed')
    assert.strictEqual(documentsStore.lifeInUk.urn, 'LITUK-99887766')
    assert.strictEqual(documentsStore.englishTest.referenceNo, 'TCL-12345678')

    // 3. Add Custom Evidence Item to Residence Checklist Year 1
    documentsStore.addCustomDocumentItem(1, {
      title: 'Tenancy Agreement Copy',
      category: 'Housing',
    })

    const customItem = documentsStore.residenceChecklist[1].find((i) => i.title === 'Tenancy Agreement Copy')
    assert.notStrictEqual(customItem, undefined)
    assert.strictEqual(customItem.title, 'Tenancy Agreement Copy')

    // Update item status
    documentsStore.updateDocumentItem(1, customItem.id, { status: 'collected' })
    const itemInStore = documentsStore.residenceChecklist[1].find((i) => i.id === customItem.id)
    assert.strictEqual(itemInStore.status, 'collected')

    // 4. Export Full Backup YAML
    const yamlContent = exportFullBackup(absentsStore, documentsStore)
    assert.strictEqual(typeof yamlContent, 'string')
    assert.strictEqual(yamlContent.includes('10 Downing Street'), true)
    assert.strictEqual(yamlContent.includes('LITUK-99887766'), true)

    // 5. Reset Store and Import Full Backup Package
    await documentsStore.resetAll()
    await new Promise((r) => setTimeout(r, 50))
    assert.strictEqual(documentsStore.addressHistory.length, 0)

    const restoreResult = importBackup(yamlContent, absentsStore, documentsStore)
    assert.strictEqual(restoreResult.docsImported, true)

    // Verify restored state
    assert.strictEqual(documentsStore.addressHistory.length, 1)
    assert.strictEqual(documentsStore.addressHistory[0].addressLine1, '10 Downing Street')
    assert.strictEqual(documentsStore.lifeInUk.urn, 'LITUK-99887766')
    assert.strictEqual(documentsStore.englishTest.referenceNo, 'TCL-12345678')
    const restoredCustomItem = documentsStore.residenceChecklist[1].find((i) => i.title === 'Tenancy Agreement Copy')
    assert.notStrictEqual(restoredCustomItem, undefined)
    assert.strictEqual(restoredCustomItem.status, 'collected')
  })

  it('should sanitize loaded residence checklist data by preserving standard items and pruning untouched obsolete items', () => {
    const legacyChecklist = {
      1: [
        { id: 'year_1_council_tax', title: 'Council Tax Bill', status: 'collected' },
        { id: 'year_1_employer_letter', title: 'Employer Letter', status: 'pending', notes: '' }, // Obsolete & untouched -> should prune
        { id: 'year_1_gp_nhs_letter', title: 'GP Letter', status: 'collected', notes: 'Saved' }, // Obsolete but modified -> should keep as custom
      ]
    }

    const sanitized = sanitizeResidenceChecklist(legacyChecklist, [])
    const year1 = sanitized[1]

    // Must contain 4 standard default items + 1 preserved modified legacy item (GP Letter) = 5 items total
    assert.strictEqual(year1.length, 5)

    // Standard items must exist
    assert.ok(year1.some((i) => i.id === 'year_1_council_tax' && i.status === 'collected'))
    assert.ok(year1.some((i) => i.id === 'year_1_p60_employment'))
    assert.ok(year1.some((i) => i.id === 'year_1_housing_proof'))
    assert.ok(year1.some((i) => i.id === 'year_1_bank_statements'))

    // Untouched obsolete item must be pruned
    assert.strictEqual(year1.some((i) => i.id.includes('employer_letter')), false)

    // Modified obsolete item must be preserved as custom
    const preservedGp = year1.find((i) => i.id.includes('gp_nhs_letter'))
    assert.notStrictEqual(preservedGp, undefined)
    assert.strictEqual(preservedGp.isCustom, true)
    assert.strictEqual(preservedGp.notes, 'Saved')
  })

  it('should store, retrieve, and process PDF binary file data (eagle-2.pdf test material)', async () => {
    const pdfPath = path.join(process.cwd(), 'eagle-2.pdf')
    let fileBuffer

    if (fs.existsSync(pdfPath)) {
      fileBuffer = fs.readFileSync(pdfPath)
    } else {
      // In CI environments where eagle-2.pdf is uncommitted, fallback to in-memory PDF buffer
      fileBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF')
    }

    const arrayBuffer = fileBuffer.buffer.slice(fileBuffer.byteOffset, fileBuffer.byteOffset + fileBuffer.byteLength)

    const pinia = createPinia()
    setActivePinia(pinia)
    const documentsStore = useDocumentsStore()
    await documentsStore.initStore()

    const mockFileObj = {
      name: 'eagle-2.pdf',
      type: 'application/pdf',
      size: fileBuffer.length,
      arrayBuffer: async () => arrayBuffer,
    }

    const savedRecord = await documentsStore.uploadFile(mockFileObj, 'year_1')
    assert.ok(savedRecord.id)
    assert.strictEqual(savedRecord.mimeType, 'application/pdf')
    assert.strictEqual(savedRecord.name, 'eagle-2.pdf')

    const fullRecord = await documentsStore.getFullFileRecord(savedRecord.id)
    assert.notStrictEqual(fullRecord, null)
    assert.ok(fullRecord.data instanceof ArrayBuffer || fullRecord.data instanceof Uint8Array)
    assert.strictEqual(fullRecord.data.byteLength, fileBuffer.length)
  })
})

describe('Companion Profile Share Eligibility Validation', () => {
  function isProfileShareable(profileId, record, profilesData) {
    if (!profileId || !record || !record.startDate) return false
    const profilePayload = profilesData?.[profileId]
    const visaStartDate = profilePayload?.visaStartDate || ''
    if (!visaStartDate) return false
    if (record.startDate < visaStartDate) return false
    const ukArrivalDate = profilePayload?.ukArrivalDate || ''
    if (ukArrivalDate && record.startDate < ukArrivalDate) return false
    return true
  }

  function getProfileShareDisabledReason(profileId, record, profilesData) {
    if (!profileId || !record) return ''
    const profilePayload = profilesData?.[profileId]
    const visaStartDate = profilePayload?.visaStartDate || ''
    const ukArrivalDate = profilePayload?.ukArrivalDate || ''
    if (!visaStartDate) {
      return 'Visa start date not set'
    }
    if (record.startDate && record.startDate < visaStartDate) {
      return `Before visa start (${visaStartDate})`
    }
    if (ukArrivalDate && record.startDate && record.startDate < ukArrivalDate) {
      return `Before UK arrival (${ukArrivalDate})`
    }
    return ''
  }

  const mockProfilesData = {
    profile_no_visa: {
      visaStartDate: '',
      ukArrivalDate: '',
      absences: [],
    },
    profile_late_visa: {
      visaStartDate: '2023-01-01',
      ukArrivalDate: '2023-01-10',
      absences: [],
    },
    profile_late_arrival: {
      visaStartDate: '2021-06-01',
      ukArrivalDate: '2023-01-01',
      absences: [],
    },
    profile_early_visa: {
      visaStartDate: '2021-06-01',
      ukArrivalDate: '2021-06-15',
      absences: [],
    },
  }

  const mockRecord = {
    id: 'trip_1',
    startDate: '2022-05-10',
    endDate: '2022-05-20',
  }

  it('should mark profile without visa start date as ineligible with correct reason', () => {
    const eligible = isProfileShareable('profile_no_visa', mockRecord, mockProfilesData)
    assert.strictEqual(eligible, false)

    const reason = getProfileShareDisabledReason('profile_no_visa', mockRecord, mockProfilesData)
    assert.strictEqual(reason, 'Visa start date not set')
  })

  it('should mark profile with later visa start date as ineligible with correct reason', () => {
    const eligible = isProfileShareable('profile_late_visa', mockRecord, mockProfilesData)
    assert.strictEqual(eligible, false)

    const reason = getProfileShareDisabledReason('profile_late_visa', mockRecord, mockProfilesData)
    assert.strictEqual(
      reason,
      'Before visa start (2023-01-01)',
    )
  })

  it('should mark profile with earlier visa start date but later UK arrival date as ineligible with correct reason', () => {
    const eligible = isProfileShareable('profile_late_arrival', mockRecord, mockProfilesData)
    assert.strictEqual(eligible, false)

    const reason = getProfileShareDisabledReason('profile_late_arrival', mockRecord, mockProfilesData)
    assert.strictEqual(
      reason,
      'Before UK arrival (2023-01-01)',
    )
  })

  it('should mark profile with earlier or equal visa start date and UK arrival date as eligible with no disabled reason', () => {
    const eligible = isProfileShareable('profile_early_visa', mockRecord, mockProfilesData)
    assert.strictEqual(eligible, true)

    const reason = getProfileShareDisabledReason('profile_early_visa', mockRecord, mockProfilesData)
    assert.strictEqual(reason, '')
  })

  it('should handle select-all toggling respecting only eligible profiles', () => {
    const otherProfiles = [
      { id: 'profile_no_visa' },
      { id: 'profile_late_visa' },
      { id: 'profile_late_arrival' },
      { id: 'profile_early_visa' },
    ]

    const eligibleIds = otherProfiles
      .map((p) => p.id)
      .filter((id) => isProfileShareable(id, mockRecord, mockProfilesData))

    assert.deepStrictEqual(eligibleIds, ['profile_early_visa'])

    let selectedIds = []

    // Select all eligible
    selectedIds = Array.from(new Set([...selectedIds, ...eligibleIds]))
    assert.deepStrictEqual(selectedIds, ['profile_early_visa'])

    // Deselect all eligible
    selectedIds = selectedIds.filter((id) => !eligibleIds.includes(id))
    assert.deepStrictEqual(selectedIds, [])
  })
})

describe('Address History Housing Status Options & Localization', () => {
  it('should have localized strings for all housing statuses in en and zh-HK locales', () => {
    const expectedKeys = [
      'housing_status',
      'housing_rented',
      'housing_owned',
      'housing_with_family',
      'housing_other',
    ]

    for (const key of expectedKeys) {
      assert.ok(en.document[key], `en.document.${key} must be defined`)
      assert.ok(typeof en.document[key] === 'string' && en.document[key].trim().length > 0)
      assert.ok(!en.document[key].startsWith('document.'), `en.document.${key} should not be a raw placeholder`)

      assert.ok(zhHK.document[key], `zhHK.document.${key} must be defined`)
      assert.ok(typeof zhHK.document[key] === 'string' && zhHK.document[key].trim().length > 0)
      assert.ok(!zhHK.document[key].startsWith('document.'), `zhHK.document.${key} should not be a raw placeholder`)
    }
  })

  it('should generate valid housingStatusOptions with translated titles and values without placeholders', () => {
    const mockTEn = (key) => {
      const parts = key.split('.')
      return en[parts[0]]?.[parts[1]] || key
    }

    const housingStatusOptionsEn = [
      { title: mockTEn('document.housing_rented'), value: 'rented' },
      { title: mockTEn('document.housing_owned'), value: 'owned' },
      { title: mockTEn('document.housing_with_family'), value: 'with_family' },
      { title: mockTEn('document.housing_other'), value: 'other' },
    ]

    assert.strictEqual(housingStatusOptionsEn.length, 4)
    for (const opt of housingStatusOptionsEn) {
      assert.ok(['rented', 'owned', 'with_family', 'other'].includes(opt.value))
      assert.ok(opt.title && !opt.title.startsWith('document.'), `Option ${opt.value} should have valid title`)
    }
    assert.strictEqual(housingStatusOptionsEn[0].title, 'Rented (Private / Social)')
    assert.strictEqual(housingStatusOptionsEn[1].title, 'Owned / Mortgage')
    assert.strictEqual(housingStatusOptionsEn[2].title, 'Living with Family / Friends')
    assert.strictEqual(housingStatusOptionsEn[3].title, 'Other (Student Accommodation / Temporary)')

    const mockTZh = (key) => {
      const parts = key.split('.')
      return zhHK[parts[0]]?.[parts[1]] || key
    }

    const housingStatusOptionsZh = [
      { title: mockTZh('document.housing_rented'), value: 'rented' },
      { title: mockTZh('document.housing_owned'), value: 'owned' },
      { title: mockTZh('document.housing_with_family'), value: 'with_family' },
      { title: mockTZh('document.housing_other'), value: 'other' },
    ]

    assert.strictEqual(housingStatusOptionsZh[0].title, '租屋 (私人租賃 / 公屋)')
    assert.strictEqual(housingStatusOptionsZh[1].title, '自置物業 / 按揭')
    assert.strictEqual(housingStatusOptionsZh[2].title, '與家人/朋友同住')
    assert.strictEqual(housingStatusOptionsZh[3].title, '其他 (學生宿舍 / 暫住)')
  })

  it('should properly store address entries with all valid housing statuses', () => {
    setActivePinia(createPinia())
    const docStore = useDocumentsStore()
    const statuses = ['rented', 'owned', 'with_family', 'other']

    for (let i = 0; i < statuses.length; i++) {
      const status = statuses[i]
      const addr = docStore.addAddress({
        addressLine1: `${i + 1} High Street`,
        city: 'London',
        postcode: 'SW1A 1AA',
        startDate: `202${i}-01-01`,
        housingStatus: status,
      })
      assert.strictEqual(addr.housingStatus, status)
    }

    assert.strictEqual(docStore.addressHistory.length, 4)
  })

  it('should reset custom range query boundaries via AbsenceView watchers and methods when key dates, data import, or profile changes', async () => {
    await dbService.clear()
    setActivePinia(createPinia())
    const absentsStore = useAbsentsStore()
    await absentsStore.initStore()

    // Extract actual method and watcher handlers from AbsenceView.vue
    const absenceViewSource = fs.readFileSync(
      path.join(process.cwd(), 'src/views/AbsenceView.vue'),
      'utf8',
    )
    assert.ok(
      absenceViewSource.includes("'absentsStore.visaStartDate'"),
      'AbsenceView.vue must watch absentsStore.visaStartDate',
    )
    assert.ok(
      absenceViewSource.includes("'absentsStore.dataImportVersion'"),
      'AbsenceView.vue must watch absentsStore.dataImportVersion',
    )
    assert.ok(
      absenceViewSource.includes("'profilesStore.activeProfileId'"),
      'AbsenceView.vue must watch profilesStore.activeProfileId',
    )

    const resetMethodMatch = absenceViewSource.match(
      /resetQueryDateRangeToMax\(\)\s*\{([\s\S]*?)\n\s*\},/,
    )
    assert.ok(resetMethodMatch, 'resetQueryDateRangeToMax method must be defined in AbsenceView.vue')
    const resetQueryDateRangeToMaxFn = new Function(
      'getMaxSegmentTreeReturnDate',
      `return function() { ${resetMethodMatch[1]} }`,
    )(getMaxSegmentTreeReturnDate)

    const visaStartWatchMatch = absenceViewSource.match(
      /'absentsStore\.visaStartDate':\s*\{\s*immediate:\s*true,\s*handler\(newVal\)\s*\{([\s\S]*?)\n\s*\},\s*\},/,
    )
    assert.ok(visaStartWatchMatch, 'visaStartDate watcher handler must be defined in AbsenceView.vue')
    const onVisaStartDateChange = new Function(
      'newVal',
      visaStartWatchMatch[1],
    )

    const dataImportWatchMatch = absenceViewSource.match(
      /'absentsStore\.dataImportVersion':\s*\{\s*handler\(\)\s*\{([\s\S]*?)\n\s*\},\s*\},/,
    )
    assert.ok(dataImportWatchMatch, 'dataImportVersion watcher handler must be defined in AbsenceView.vue')
    const onDataImportVersionChange = new Function(dataImportWatchMatch[1])

    const vm = {
      absentsStore,
      queryForm: { startDate: '', endDate: '' },
      editingId: null,
      resetFormCalled: false,
      resetForm() {
        this.editingId = null
        this.resetFormCalled = true
      },
    }
    vm.resetQueryDateRangeToMax = resetQueryDateRangeToMaxFn.bind(vm)

    // 1. Initial key dates setup: 2020-01-01
    absentsStore.setVisaStartDate('2020-01-01')
    onVisaStartDateChange.call(vm, absentsStore.visaStartDate)
    assert.strictEqual(vm.queryForm.startDate, '2020-01-01')
    assert.strictEqual(vm.queryForm.endDate, getMaxSegmentTreeReturnDate('2020-01-01'))

    // 2. User narrows custom query range and starts editing a record
    vm.queryForm.startDate = '2021-01-01'
    vm.queryForm.endDate = '2021-06-01'
    vm.editingId = 'rec_123'

    // 3. Key dates updated via dialog: visa start moves to 2022-01-01
    absentsStore.setVisaAndArrivalDates({
      visaStartDate: '2022-01-01',
      visaExpiryDate: '2027-01-01',
      ukArrivalDate: '2022-01-01',
      ilrApprovedDate: '',
    })
    onDataImportVersionChange.call(vm)
    assert.strictEqual(vm.queryForm.startDate, '2022-01-01')
    assert.strictEqual(vm.queryForm.endDate, getMaxSegmentTreeReturnDate('2022-01-01'))
    assert.strictEqual(vm.editingId, null)

    // 4. Data import changes key dates and increments dataImportVersion
    vm.queryForm.startDate = '2023-01-01'
    vm.queryForm.endDate = '2023-06-01'
    const initialImportVersion = absentsStore.dataImportVersion
    const yamlData = `
visa_start_date: '2024-05-01'
visa_expiry_date: '2029-05-01'
uk_arrival_date: '2024-05-01'
absences:
  - startDate: '2025-06-01'
    endDate: '2025-06-20'
`
    absentsStore.importYAML(yamlData)
    assert.strictEqual(absentsStore.dataImportVersion > initialImportVersion, true)
    onDataImportVersionChange.call(vm)
    assert.strictEqual(vm.queryForm.startDate, '2024-05-01')
    assert.strictEqual(vm.queryForm.endDate, getMaxSegmentTreeReturnDate('2024-05-01'))

    // 5. Profile reload via initStore() with same visaStartDate increments dataImportVersion and resets custom range
    vm.queryForm.startDate = '2024-08-01'
    vm.queryForm.endDate = '2024-09-01'
    const versionBeforeReload = absentsStore.dataImportVersion
    await absentsStore.initStore()
    assert.strictEqual(absentsStore.dataImportVersion > versionBeforeReload, true)
    onDataImportVersionChange.call(vm)
    assert.strictEqual(vm.queryForm.startDate, '2024-05-01')
    assert.strictEqual(vm.queryForm.endDate, getMaxSegmentTreeReturnDate('2024-05-01'))

    // 6. Clearing absences resets tracking period to empty
    await absentsStore.clearAbsences()
    onDataImportVersionChange.call(vm)
    assert.strictEqual(vm.queryForm.startDate, '')
    assert.strictEqual(vm.queryForm.endDate, '')
  })

  it('should delete a user absence record and guard auto-arrival record via AbsenceView confirmDelete/executeDelete', async () => {
    setActivePinia(createPinia())
    const absentsStore = useAbsentsStore()
    await absentsStore.initStore()
    await absentsStore.clearAbsences()

    absentsStore.setVisaAndArrivalDates({
      visaStartDate: '2021-06-01',
      visaExpiryDate: '2026-06-01',
      ukArrivalDate: '2021-06-15',
      ilrApprovedDate: '',
    })
    await Promise.resolve()

    const autoArrivalRecord = absentsStore.absences.find((item) => item.isAutoArrival)
    assert.ok(autoArrivalRecord, 'auto_uk_arrival_record should exist')

    const daysBeforeUserTrip = absentsStore.totalDaysAbsent
    const addedRecord = absentsStore.addAbsence({
      startDate: '2022-07-01',
      endDate: '2022-07-20',
      dest: 'Hong Kong',
    })
    assert.strictEqual(absentsStore.absences.length, 2)
    assert.ok(absentsStore.totalDaysAbsent > daysBeforeUserTrip)

    const absenceViewPath = path.resolve(process.cwd(), 'src/views/AbsenceView.vue')
    const absenceViewSource = fs.readFileSync(absenceViewPath, 'utf8')

    const extractMethod = (source, signature, params = []) => {
      const escaped = signature.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const match = source.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\s*\\},`))
      assert.ok(match, `${signature} must be defined in AbsenceView.vue`)
      return new Function(...params, match[1])
    }
    const confirmDeleteFn = extractMethod(absenceViewSource, 'confirmDelete(item)', ['item'])
    const executeDeleteFn = extractMethod(absenceViewSource, 'executeDelete()')

    const vm = {
      absentsStore,
      editingId: null,
      deleteDialog: { show: false, id: null, dest: '' },
      snackbar: { show: false, text: '', color: 'success' },
      $t: (key) => (key === 'absence.record_deleted_success' ? en.absence.record_deleted_success : key),
      resetForm() {
        this.editingId = null
      },
      showSnackbar(text, color = 'success') {
        this.snackbar = { show: true, text, color }
      },
    }

    // 1. Auto-arrival record should be ignored by confirmDelete
    confirmDeleteFn.call(vm, autoArrivalRecord)
    assert.strictEqual(vm.deleteDialog.show, false)
    assert.strictEqual(vm.deleteDialog.id, null)

    // 2. If executeDelete receives a protected record ID, it surfaces the error and preserves editingId
    vm.editingId = addedRecord.id
    vm.deleteDialog = { show: true, id: autoArrivalRecord.id, dest: 'UK Arrival' }
    executeDeleteFn.call(vm)
    assert.strictEqual(absentsStore.absences.length, 2)
    assert.strictEqual(vm.editingId, addedRecord.id)
    assert.strictEqual(vm.deleteDialog.show, false)
    assert.strictEqual(vm.snackbar.show, true)
    assert.strictEqual(vm.snackbar.color, 'error')
    assert.ok(vm.snackbar.text.includes('Initial UK Entry record'))

    // 3. Confirming deletion of user record populates deleteDialog
    confirmDeleteFn.call(vm, addedRecord)
    assert.strictEqual(vm.deleteDialog.show, true)
    assert.strictEqual(vm.deleteDialog.id, addedRecord.id)

    // 4. Executing deletion removes record, updates segment tree, resets form, closes dialog, and notifies
    executeDeleteFn.call(vm)
    assert.strictEqual(absentsStore.absences.length, 1)
    assert.strictEqual(absentsStore.absences[0].id, autoArrivalRecord.id)
    assert.strictEqual(absentsStore.totalDaysAbsent, daysBeforeUserTrip)
    assert.strictEqual(vm.editingId, null)
    assert.strictEqual(vm.deleteDialog.show, false)
    assert.strictEqual(vm.snackbar.show, true)
    assert.strictEqual(vm.snackbar.text, en.absence.record_deleted_success)
    assert.strictEqual(vm.snackbar.color, 'info')

    // 5. Verify deletion persisted in IndexedDB and survives store reload
    let persisted = null
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      persisted = await dbService.getItem('bno_absences')
      if (Array.isArray(persisted) && persisted.length === 1) break
    }
    assert.ok(Array.isArray(persisted), 'bno_absences should be persisted as an array')
    assert.strictEqual(persisted.length, 1)
    assert.ok(!persisted.some((r) => r.id === addedRecord.id))

    setActivePinia(createPinia())
    const reloadedStore = useAbsentsStore()
    await reloadedStore.initStore()
    assert.strictEqual(reloadedStore.absences.length, 1)
    assert.strictEqual(reloadedStore.absences[0].id, autoArrivalRecord.id)
    assert.strictEqual(reloadedStore.totalDaysAbsent, daysBeforeUserTrip)
  })
})
