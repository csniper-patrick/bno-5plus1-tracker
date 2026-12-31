import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  parseDateUTC,
  normalizeDate,
  getMaxSegmentTreeReturnDate,
  calculateDays,
  formatDisplayDate,
  getCountdownParts,
  formatCountdown,
  getTodayUTCDateStr,
  formatDateOrDash,
  formatDateWithCountdown,
} from '../src/utils/date.js'
import { formatNin } from '../src/utils/format.js'
import { generateId } from '../src/utils/id.js'
import { computeSha256Hex, toCanonicalBlobId, isCanonicalBlobId } from '../src/utils/hash.js'
import { AbsenceSegmentTree } from '../src/utils/segmentTree.js'
import {
  createEmptyDocumentsPayload,
  createEmptyProfilePayload,
  sanitizeFolderId,
  isSafeFileName,
  isSafeFolderSegment,
  isSafeZipRelativePath,
  normalizeAllowedMimeType,
  normalizeVaultEntry,
  resolveUniqueFilename,
  sanitizeVaultLinksForProfile,
  isPdfFile,
  getVaultFileIcon,
  getVaultFileColor,
  getVaultFolderLabel,
} from '../src/utils/vault.js'
import {
  getDocumentStatusColor,
  getDocumentStatusText,
  getChecklistItemTitle,
} from '../src/utils/document.js'
import {
  AUTO_ARRIVAL_ID,
  isAutoArrivalRecord,
  compareAbsences,
  normalizeAbsenceStops,
  isProfileShareableForAbsence,
  getProfileShareDisabledReasonKey,
  isFutureAbsence,
  isOngoingAbsence,
} from '../src/utils/absence.js'
import {
  DEFAULT_FOLDERS,
  VALID_FOLDER_IDS,
  VAULT_ERROR_CODES,
  isStandardChecklistItemId,
  canonicalizeChecklistItemId,
} from '../src/constants/documents.js'
import { SOCIAL_PLATFORM_CONFIG, getSocialPlatformConfig } from '../src/constants/social.js'
import * as storageKeys from '../src/constants/storageKeys.js'
import { validateBackupData, validateZipManifest } from '../src/services/schemaValidationService.js'

// ── date.js ───────────────────────────────────────────────────────────────────
describe('date.js edge cases', () => {
  it('getCountdownParts handles month-end before Feb, borrows, leap years, and invalid inputs', () => {
    // Regression: previously returned { years: 0, months: 1, days: -2 }
    assert.deepStrictEqual(getCountdownParts('2026-03-01', '2026-01-31'), {
      years: 0,
      months: 1,
      days: 1,
    })
    assert.deepStrictEqual(getCountdownParts('2026-02-28', '2026-01-31'), {
      years: 0,
      months: 0,
      days: 28,
    })
    assert.deepStrictEqual(getCountdownParts('2024-03-01', '2024-01-31'), {
      years: 0,
      months: 1,
      days: 1,
    })
    assert.deepStrictEqual(getCountdownParts('2026-03-01', '2026-01-15'), {
      years: 0,
      months: 1,
      days: 14,
    })
    // months < 0 borrow
    assert.deepStrictEqual(getCountdownParts('2027-02-10', '2025-05-15'), {
      years: 1,
      months: 8,
      days: 26,
    })
    // Invalid / past / equal
    assert.strictEqual(getCountdownParts(null, '2026-01-01'), null)
    assert.strictEqual(getCountdownParts('invalid', '2026-01-01'), null)
    assert.strictEqual(getCountdownParts('2026-01-01', 'invalid'), null)
    assert.strictEqual(getCountdownParts('2026-01-01', '2026-01-01'), null)
    // Default fromDateInput = null (uses UTC today)
    assert.strictEqual(getCountdownParts('2000-01-01'), null)
    assert.ok(getCountdownParts('2099-01-01').years >= 70)
    // Date object inputs
    assert.deepStrictEqual(
      getCountdownParts(new Date('2027-06-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z')),
      { years: 1, months: 0, days: 0 },
    )
  })

  it('formatCountdown handles locales and invalid targets', () => {
    assert.strictEqual(formatCountdown('2027-06-01', 'en', '2026-06-01'), '1 yr to go')
    assert.strictEqual(formatCountdown('2026-08-01', 'zh-TW', '2026-06-01'), '剩餘 2 個月')
    assert.strictEqual(formatCountdown('2026-06-10', 'zh-CN', '2026-06-01'), '剩餘 9 日')
    assert.strictEqual(formatCountdown('2026-06-10', '', '2026-06-01'), '9 days to go')
    assert.strictEqual(formatCountdown('invalid', 'en', '2026-06-01'), '')
  })

  it('parseDateUTC, normalizeDate, formatDisplayDate, calculateDays, getMaxSegmentTreeReturnDate', () => {
    assert.ok(parseDateUTC(new Date('2024-05-01T12:30:00Z')) instanceof Date)
    assert.strictEqual(parseDateUTC('2023-02-29'), null)
    assert.strictEqual(parseDateUTC('2024-04-31'), null)
    assert.strictEqual(parseDateUTC('2024-01'), null)
    assert.strictEqual(
      parseDateUTC('2024-05-10T10:00:00Z').toISOString(),
      '2024-05-10T00:00:00.000Z',
    )

    assert.strictEqual(normalizeDate('2024-3-5'), '2024-03-05')
    assert.strictEqual(normalizeDate(12345), '12345')

    assert.strictEqual(calculateDays('invalid', '2024-01-10'), 0)
    assert.strictEqual(calculateDays('2024-01-01', 'invalid'), 0)

    const formattedZh = formatDisplayDate('2024-05-10', 'zh-HK')
    assert.ok(formattedZh.includes('2024'))
    const formattedFallback = formatDisplayDate('2024-05-10', '')
    assert.ok(formattedFallback.includes('2024'))

    assert.strictEqual(getMaxSegmentTreeReturnDate('2024-01-01', 10), '2024-01-11')
  })
})

// ── format.js & id.js & hash.js ───────────────────────────────────────────────
describe('format.js, id.js, and hash.js edge cases', () => {
  it('formatNin formats all length branches and ignores invalid inputs', () => {
    assert.strictEqual(formatNin(null), '')
    assert.strictEqual(formatNin(undefined), '')
    assert.strictEqual(formatNin(12345), '12 34 5')
    assert.strictEqual(formatNin('---   '), '')
    assert.strictEqual(formatNin('q'), 'Q')
    assert.strictEqual(formatNin('qq'), 'QQ')
    assert.strictEqual(formatNin('qq1'), 'QQ 1')
    assert.strictEqual(formatNin('qq12'), 'QQ 12')
    assert.strictEqual(formatNin('qq123'), 'QQ 12 3')
    assert.strictEqual(formatNin('qq1234'), 'QQ 12 34')
    assert.strictEqual(formatNin('qq12345'), 'QQ 12 34 5')
    assert.strictEqual(formatNin('qq123456'), 'QQ 12 34 56')
    assert.strictEqual(formatNin('qq123456abc'), 'QQ 12 34 56 A')
  })

  it('generateId handles custom prefix, empty prefix, uniqueness, and missing crypto.randomUUID', () => {
    const a = generateId('trip')
    const b = generateId('trip')
    assert.ok(a.startsWith('trip_'))
    assert.notStrictEqual(a, b)

    const noPrefix = generateId('')
    assert.ok(!noPrefix.startsWith('_'))

    const origCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined })
    try {
      const fallbackId = generateId('fb')
      assert.ok(fallbackId.startsWith('fb_'))
    } finally {
      if (origCrypto) Object.defineProperty(globalThis, 'crypto', origCrypto)
      else delete globalThis.crypto
    }
  })

  it('computeSha256Hex and toCanonicalBlobId handle ArrayBuffer, DataView, sliced subarray, and invalid inputs; isCanonicalBlobId checks format', async () => {
    const ab = new Uint8Array([1, 2, 3, 4]).buffer
    const fullHex = await computeSha256Hex(ab)
    assert.strictEqual(fullHex.length, 64)
    assert.strictEqual(await toCanonicalBlobId(new Uint8Array(ab)), `sha256_${fullHex}`)

    const dv = new DataView(ab, 1, 2)
    const sub = new Uint8Array(ab, 1, 2)
    assert.strictEqual(await computeSha256Hex(dv), await computeSha256Hex(sub))

    await assert.rejects(() => computeSha256Hex('abc'), TypeError)
    await assert.rejects(() => computeSha256Hex(null), TypeError)

    assert.strictEqual(isCanonicalBlobId('sha256_' + 'a'.repeat(64)), true)
    assert.strictEqual(isCanonicalBlobId('sha256_' + 'a'.repeat(65)), false)
    assert.strictEqual(isCanonicalBlobId('sha256_' + 'g'.repeat(64)), false)
    assert.strictEqual(isCanonicalBlobId(123), false)
  })
})

// ── segmentTree.js ────────────────────────────────────────────────────────────
describe('AbsenceSegmentTree edge cases', () => {
  it('handles default capacity, negative/small size, 1D array build, overlapping intervals, and clamping', () => {
    const def = new AbsenceSegmentTree()
    assert.strictEqual(def.cap, 8192)

    const neg = new AbsenceSegmentTree(-5)
    assert.strictEqual(neg.cap, 0)

    const one = new AbsenceSegmentTree(1)
    assert.strictEqual(one.cap, 2)

    const st = new AbsenceSegmentTree(10)
    st.build([0, 1, 0, 1, 1], 1)
    assert.strictEqual(st.query(0, 4), 3)

    // Overlapping intervals keep coverage until both removed
    st.build(
      [
        { startIdx: 2, endIdx: 5 },
        { startIdx: 4, endIdx: 7 },
        { startIdx: 8, endIdx: 3 }, // reversed ignored
        {}, // empty ignored
      ],
      1,
    )
    assert.strictEqual(st.query(0, 9), 6)
    st.updateRange(4, 5, -1)
    assert.strictEqual(st.query(4, 5), 2) // still covered by second interval

    // No-op & out-of-bounds clamping
    st.updateRange(0, 2, 0)
    st.updateRange(5, 2, 1)
    assert.strictEqual(st.query(-5, 2), 1)
    assert.strictEqual(st.query(3, 100), 5)

    // Underflow clamps to 0 so subsequent +1 restores 1
    st.updateRange(0, 0, -5)
    assert.strictEqual(st.queryPoint(0), 0)
    st.updateRange(0, 0, 1)
    assert.strictEqual(st.queryPoint(0), 1)
  })
})

// ── vault.js & constants ──────────────────────────────────────────────────────
describe('vault.js utilities & domain constants', () => {
  it('covers empty payload builders, folder sanitization, icons/colors/labels, and MIME helpers', () => {
    const docs = createEmptyDocumentsPayload()
    assert.ok(Array.isArray(docs.vaultFiles))
    assert.strictEqual(docs.vaultFiles.length, 0)

    const profile = createEmptyProfilePayload()
    assert.deepStrictEqual(profile.absences, [])
    assert.ok(profile.documents)

    assert.strictEqual(sanitizeFolderId(' year_1 '), 'year_1')
    assert.strictEqual(sanitizeFolderId('unknown'), 'other')
    assert.strictEqual(sanitizeFolderId(null), 'other')

    assert.strictEqual(isSafeFileName('report..final.pdf'), true)
    assert.strictEqual(isSafeFileName('..'), false)
    assert.strictEqual(isSafeFileName('.'), false)
    assert.strictEqual(isSafeFileName('a\0b.pdf'), false)
    assert.strictEqual(isSafeFolderSegment('year_1'), true)
    assert.strictEqual(isSafeFolderSegment('..'), false)
    assert.strictEqual(isSafeZipRelativePath('year_1//a.pdf'), false)
    assert.strictEqual(isSafeZipRelativePath('./a.pdf'), false)
    assert.strictEqual(isSafeZipRelativePath('\\a.pdf'), false)

    assert.strictEqual(normalizeAllowedMimeType('', 'photo.jpeg'), 'image/jpeg')
    assert.strictEqual(normalizeAllowedMimeType('', 'pic.png'), 'image/png')
    assert.strictEqual(normalizeAllowedMimeType('', 'pic.webp'), 'image/webp')
    assert.strictEqual(normalizeAllowedMimeType('', 'evil.exe'), 'application/octet-stream')
    assert.strictEqual(normalizeAllowedMimeType('', '.pdf'), 'application/octet-stream')

    assert.strictEqual(isPdfFile('application/pdf', 'a.txt'), true)
    assert.strictEqual(isPdfFile('application/x-pdf', 'a.txt'), true)
    assert.strictEqual(isPdfFile('', 'DOC.PDF'), true)
    assert.strictEqual(isPdfFile('image/png', 'a.png'), false)

    assert.strictEqual(getVaultFileColor('application/pdf', 'a.pdf'), 'error')
    assert.strictEqual(getVaultFileColor('image/png', 'a.png'), 'info')
    assert.strictEqual(getVaultFileColor('text/plain', 'a.txt'), 'secondary')
    assert.strictEqual(getVaultFileColor('', 'a.bin'), 'grey')

    assert.ok(getVaultFileIcon('application/pdf', 'a.pdf').includes('pdf'))
    assert.ok(getVaultFileIcon('image/png', 'a.png').includes('image'))
    assert.strictEqual(getVaultFileIcon('text/plain', 'a.txt'), 'mdi-file-document-outline')

    assert.strictEqual(
      getVaultFolderLabel('', (k) => k),
      '',
    )
    assert.strictEqual(
      getVaultFolderLabel('year_1', () => 'Year 1 Label'),
      'Year 1 Label',
    )
    assert.strictEqual(getVaultFolderLabel('year_1', null), 'year_1')
  })

  it('normalizeVaultEntry, resolveUniqueFilename, and sanitizeVaultLinksForProfile edge cases', () => {
    const empty = normalizeVaultEntry(null)
    assert.strictEqual(empty.id, '')
    assert.strictEqual(empty.name, 'unnamed')
    assert.strictEqual(empty.folderId, 'other')
    const entry = normalizeVaultEntry({
      id: 'sha256_' + '1'.repeat(64),
      name: '   ',
      linkedYear: 2,
      linkedItemId: 'year_2_council_tax',
      linkedAddressId: 'addr_should_lose',
      size: -5,
    })
    assert.strictEqual(entry.name, 'unnamed')
    assert.strictEqual(entry.linkedItemId, 'year_2_council_tax')
    assert.strictEqual(entry.linkedAddressId, null)
    assert.strictEqual(entry.size, 0)

    const badYear = normalizeVaultEntry({
      id: 'x',
      name: 'a.pdf',
      linkedYear: 9,
      linkedItemId: 'i1',
    })
    assert.strictEqual(badYear.linkedYear, null)
    assert.strictEqual(badYear.linkedItemId, null)

    assert.strictEqual(resolveUniqueFilename('', null, 'other'), 'unnamed')

    const sanitized = sanitizeVaultLinksForProfile(
      [
        {
          id: 'sha256_' + '2'.repeat(64),
          name: 'cross.pdf',
          folderId: 'year_1',
          linkedYear: 1,
          linkedItemId: 'year_2_council_tax',
        },
      ],
      {},
    )
    assert.strictEqual(sanitized[0].linkedYear, null)
    assert.strictEqual(sanitized[0].linkedItemId, null)
    assert.deepStrictEqual(sanitizeVaultLinksForProfile(null, {}), [])
  })

  it('constants invariants: documents.js, social.js, storageKeys.js', () => {
    assert.strictEqual(Object.isFrozen(VAULT_ERROR_CODES), true)
    assert.strictEqual(VALID_FOLDER_IDS.size, DEFAULT_FOLDERS.length)
    assert.strictEqual(isStandardChecklistItemId(1, 'year_1_council_tax'), true)
    assert.strictEqual(isStandardChecklistItemId('2', 'p60_employment'), true)
    assert.strictEqual(isStandardChecklistItemId(1, 'year_2_council_tax'), false)
    assert.strictEqual(isStandardChecklistItemId(0, 'council_tax'), false)
    assert.strictEqual(isStandardChecklistItemId(6, 'council_tax'), false)
    assert.strictEqual(isStandardChecklistItemId(1, 'custom_123'), false)

    assert.strictEqual(canonicalizeChecklistItemId(3, 'bank_statements'), 'year_3_bank_statements')
    assert.strictEqual(
      canonicalizeChecklistItemId(3, 'year_3_bank_statements'),
      'year_3_bank_statements',
    )
    assert.strictEqual(canonicalizeChecklistItemId(3, 'custom_xyz'), 'custom_xyz')

    assert.strictEqual(Object.isFrozen(SOCIAL_PLATFORM_CONFIG), true)
    assert.deepStrictEqual(getSocialPlatformConfig('x'), getSocialPlatformConfig('twitter'))
    assert.strictEqual(getSocialPlatformConfig('Facebook').icon, 'mdi-open-in-new')
    assert.strictEqual(getSocialPlatformConfig(null).icon, 'mdi-open-in-new')

    const keys = Object.values(storageKeys)
    assert.strictEqual(keys.length, 10)
    assert.strictEqual(new Set(keys).size, 10)
    assert.ok(keys.every((k) => typeof k === 'string' && k.length > 0))
  })
})

// ── schemaValidationService.js ────────────────────────────────────────────────
describe('schemaValidationService exhaustive validation', () => {
  it('validateBackupData rejects non-objects/arrays and validates legacy aliases, stops, and residenceChecklist', () => {
    assert.strictEqual(validateBackupData(null).isValid, false)
    assert.strictEqual(validateBackupData([]).isValid, false)
    assert.strictEqual(validateBackupData('str').isValid, false)

    const badDates = validateBackupData({
      uk_arrival_date: 'bad',
      ilr_approved_date: 'bad',
    })
    assert.strictEqual(badDates.isValid, false)
    assert.ok(badDates.errors.length >= 2)

    const badAbs = validateBackupData({
      records: [
        null,
        {
          id: '   ',
          start_date: 'not-date',
          end_date: 'bad',
          stops: ['bad-stop', { date: 'bad' }],
        },
      ],
    })
    assert.strictEqual(badAbs.isValid, false)
    assert.ok(badAbs.errors.some((e) => e.includes('must be an object')))
    assert.ok(badAbs.errors.some((e) => e.includes('Invalid stop date')))

    // Flat legacy docs with warnings on unknown enums + invalid residenceChecklist year
    const flatDocs = validateBackupData({
      lifeInUk: { status: 'bogus_liuk' },
      englishTest: { type: 'bogus_type', status: 'bogus_status' },
      nationalInsurance: { status: 'bogus_ni' },
      addresses: [null, { start_date: 'bad', end_date: 'bad' }],
      residenceChecklist: {
        6: [],
        1: [null, { importance: 'critical_bogus', status: 'weird' }],
      },
    })
    assert.strictEqual(flatDocs.isValid, false)
    assert.ok(flatDocs.warnings.some((w) => w.includes('lifeInUk')))
    assert.ok(flatDocs.warnings.some((w) => w.includes('englishTest')))
    assert.ok(flatDocs.warnings.some((w) => w.includes('nationalInsurance')))
    assert.ok(
      flatDocs.warnings.some((w) => w.toLowerCase().includes('year')) ||
        flatDocs.errors.some((e) => e.toLowerCase().includes('year')),
    )
  })

  it('validateZipManifest reports specific errors for unsafe entries and accepts boundary sizes', () => {
    const valid = validateZipManifest([
      { name: 'zero.pdf', folderId: 'year_1', zipPath: 'year_1/zero.pdf', size: 0 },
      { name: 'max.pdf', folderId: 'other', zipPath: 'other/max.pdf', size: 10 * 1024 * 1024 },
    ])
    assert.strictEqual(valid.isValid, true)

    assert.strictEqual(validateZipManifest([null]).isValid, false)
    assert.ok(
      validateZipManifest([{ name: 'a\0b.pdf', folderId: 'other' }]).errors.some((e) =>
        e.includes('name'),
      ),
    )
    assert.ok(
      validateZipManifest([{ name: 'ok.pdf', folderId: '..' }]).errors.some((e) =>
        e.includes('folderId'),
      ),
    )
    assert.ok(
      validateZipManifest([
        { name: 'ok.pdf', folderId: 'other', zipPath: 'C:/evil.pdf' },
      ]).errors.some((e) => e.includes('zipPath')),
    )
    assert.ok(
      validateZipManifest([{ name: 'ok.pdf', folderId: 'other', size: '1024' }]).errors.some((e) =>
        e.includes('size'),
      ),
    )
    assert.ok(
      validateZipManifest([{ name: 'ok.pdf', folderId: 'other', size: -Infinity }]).errors.some(
        (e) => e.includes('size'),
      ),
    )
  })
})

// ── absence.js & vault.js display helpers ─────────────────────────────────────
describe('absence.js & vault.js display helpers', () => {
  it('identifies auto-arrival records, sorts chronologically, and normalizes stops', () => {
    assert.strictEqual(isAutoArrivalRecord({ id: AUTO_ARRIVAL_ID }), true)
    assert.strictEqual(isAutoArrivalRecord({ id: 'custom', isAutoArrival: true }), true)
    assert.strictEqual(isAutoArrivalRecord({ id: 'custom' }), false)
    assert.strictEqual(isAutoArrivalRecord(null), false)

    const items = [
      { id: 'c', startDate: '2024-02-01', endDate: '2024-02-10' },
      { id: 'b', startDate: '2024-01-01', endDate: '2024-01-15' },
      { id: 'a', startDate: '2024-01-01', endDate: '2024-01-05' },
    ]
    assert.deepStrictEqual(
      items.sort(compareAbsences).map((i) => i.id),
      ['a', 'b', 'c'],
    )

    assert.deepStrictEqual(normalizeAbsenceStops(null), [])
    assert.deepStrictEqual(
      normalizeAbsenceStops({ startDate: '2024-01-01', endDate: '2024-01-10', dest: 'Paris' }),
      [
        { date: '2024-01-01', dest: 'Paris' },
        { date: '2024-01-10', dest: '' },
      ],
    )
    assert.deepStrictEqual(
      normalizeAbsenceStops({
        stops: [
          { date: '2024-01-01', dest: 'FR' },
          { date: '2024-01-05', dest: 'ES' },
          { date: '2024-01-10', dest: '' },
        ],
      }),
      [
        { date: '2024-01-01', dest: 'FR' },
        { date: '2024-01-05', dest: 'ES' },
        { date: '2024-01-10', dest: '' },
      ],
    )
  })

  it('evaluates share eligibility, disabled reasons, date formatting, and ongoing/future helpers', () => {
    const trip = { startDate: '2023-05-01', endDate: '2023-05-10' }
    assert.strictEqual(isProfileShareableForAbsence(null, trip), false)
    assert.strictEqual(isProfileShareableForAbsence({ visaStartDate: '' }, trip), false)
    assert.strictEqual(isProfileShareableForAbsence({ visaStartDate: '2024-01-01' }, trip), false)
    assert.strictEqual(
      isProfileShareableForAbsence(
        { visaStartDate: '2022-01-01', ukArrivalDate: '2023-06-01' },
        trip,
      ),
      false,
    )
    assert.strictEqual(
      isProfileShareableForAbsence(
        { visaStartDate: '2022-01-01', ukArrivalDate: '2022-02-01' },
        trip,
      ),
      true,
    )

    assert.strictEqual(
      getProfileShareDisabledReasonKey({ visaStartDate: '' }, trip).key,
      'absence.share_disabled_no_visa_start',
    )
    assert.deepStrictEqual(
      getProfileShareDisabledReasonKey({ visaStartDate: '2024-01-01' }, trip),
      { key: 'absence.share_disabled_start_before_visa', params: { date: '2024-01-01' } },
    )
    assert.deepStrictEqual(
      getProfileShareDisabledReasonKey(
        { visaStartDate: '2022-01-01', ukArrivalDate: '2023-06-01' },
        trip,
      ),
      { key: 'absence.share_disabled_start_before_arrival', params: { date: '2023-06-01' } },
    )
    assert.strictEqual(
      getProfileShareDisabledReasonKey({ visaStartDate: '2022-01-01' }, trip),
      null,
    )

    assert.strictEqual(formatDateOrDash(''), '-')
    assert.strictEqual(formatDateOrDash('2024-05-01T12:00:00Z'), '2024-05-01')
    assert.strictEqual(formatDateWithCountdown(''), '-')
    assert.ok(formatDateWithCountdown('2099-05-01', 'en-GB').startsWith('2099-05-01 ('))

    assert.match(getTodayUTCDateStr(), /^\d{4}-\d{2}-\d{2}$/)
    assert.strictEqual(isFutureAbsence({ endDate: '2025-05-02' }, '2025-05-01'), true)
    assert.strictEqual(isFutureAbsence({ endDate: '2025-05-01' }, '2025-05-01'), false)
    assert.strictEqual(
      isOngoingAbsence({ startDate: '2025-05-01', endDate: '2025-05-03' }, '2025-05-02'),
      true,
    )
    assert.strictEqual(
      isOngoingAbsence({ startDate: '2025-05-05', endDate: '2025-05-06' }, '2025-05-02'),
      false,
    )
  })

  it('maps document status colors/text and checklist item titles cleanly', () => {
    const t = (k) => `tr:${k}`
    assert.strictEqual(getDocumentStatusColor('verified'), 'success')
    assert.strictEqual(getDocumentStatusColor('passed'), 'success')
    assert.strictEqual(getDocumentStatusColor('collected'), 'info')
    assert.strictEqual(getDocumentStatusColor('scheduled'), 'info')
    assert.strictEqual(getDocumentStatusColor('pending'), 'grey')
    assert.strictEqual(getDocumentStatusColor('not_started'), 'grey')

    assert.strictEqual(getDocumentStatusText('verified', t), 'tr:document.status_verified')
    assert.strictEqual(getDocumentStatusText('custom', t), 'custom')

    assert.strictEqual(getChecklistItemTitle(null, t), '')
    assert.strictEqual(
      getChecklistItemTitle({ id: 'year_1_council_tax', title: 'Fallback' }, t),
      'tr:document.item_council_tax',
    )
    assert.strictEqual(
      getChecklistItemTitle({ id: 'custom_99', title: 'Custom Proof' }, t),
      'Custom Proof',
    )
  })
})
