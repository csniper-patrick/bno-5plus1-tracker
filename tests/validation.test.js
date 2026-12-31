import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  isValidDateStr,
  validateBackupData,
  validateZipManifest,
} from '../src/services/schemaValidationService.js'
import { parseYAML } from '../src/services/backupService.js'
import {
  toValidUTCDateStr,
  getStopMinDates,
  hasInvalidStopDate,
  hasStopDateOrderError,
} from '../src/utils/date.js'

describe('Data Validation & Schema Enforcement Unit Tests', () => {
  describe('isValidDateStr Utility', () => {
    it('should validate correct ISO YYYY-MM-DD date strings', () => {
      assert.strictEqual(isValidDateStr('2024-01-15'), true)
      assert.strictEqual(isValidDateStr('2024-02-29'), true) // 2024 is a leap year
      assert.strictEqual(isValidDateStr('2000-12-31'), true)
    })

    it('should reject invalid calendar dates or malformed date strings', () => {
      assert.strictEqual(isValidDateStr('2023-02-29'), false) // 2023 is not a leap year
      assert.strictEqual(isValidDateStr('2024-13-01'), false) // month 13
      assert.strictEqual(isValidDateStr('2024-04-31'), false) // April has 30 days
      assert.strictEqual(isValidDateStr('invalid-date'), false)
      assert.strictEqual(isValidDateStr('2024/01/15'), false)
      assert.strictEqual(isValidDateStr('0203-07-01'), false)
      assert.strictEqual(isValidDateStr('2022-07-05Tgarbage'), false)
      assert.strictEqual(isValidDateStr(''), false)
      assert.strictEqual(isValidDateStr(null), false)
    })
  })

  describe('validateBackupData Schema Enforcement', () => {
    it('should pass valid full backup schema', () => {
      const validBackup = {
        version: 1,
        visa_start_date: '2021-06-01',
        visa_expiry_date: '2026-06-01',
        uk_arrival_date: '2021-06-15',
        ilr_approved_date: '',
        absences: [
          {
            startDate: '2022-07-01',
            endDate: '2022-07-20',
            dest: 'France',
            stops: [
              { date: '2022-07-01', dest: 'France' },
              { date: '2022-07-20', dest: '' },
            ],
          },
        ],
        documents: {
          lifeInUk: { status: 'passed', testDate: '2024-05-10', urn: 'LITUK-123456' },
          englishTest: {
            type: 'b1_selt',
            status: 'passed',
            provider: 'Trinity',
            referenceNo: 'REF-123',
          },
          nationalInsurance: { number: 'QQ 12 34 56 A', status: 'received' },
          addressHistory: [
            {
              addressLine1: '10 Downing Street',
              city: 'London',
              postcode: 'SW1A 2AA',
              startDate: '2021-06-15',
              isCurrent: true,
              housingStatus: 'rented',
            },
          ],
        },
      }

      const res = validateBackupData(validBackup)
      assert.strictEqual(res.isValid, true)
      assert.strictEqual(res.errors.length, 0)
    })

    it('should detect invalid top-level key date formats', () => {
      const badBackup = {
        visa_start_date: '2021-13-01', // Invalid month 13
        visa_expiry_date: '2026-02-30', // Feb 30 does not exist
      }

      const res = validateBackupData(badBackup)
      assert.strictEqual(res.isValid, false)
      assert.strictEqual(res.errors.length, 2)
      assert.strictEqual(res.errors[0].includes('visa_start_date'), true)
      assert.strictEqual(res.errors[1].includes('visa_expiry_date'), true)
    })

    it('should detect absence record date validation errors (missing startDate, endDate < startDate)', () => {
      const badAbsences = {
        absences: [
          {
            startDate: '2023-08-20',
            endDate: '2023-08-10', // End before start
            dest: 'Spain',
          },
          {
            startDate: '', // Missing start date
            endDate: '2023-09-10',
            dest: 'Japan',
          },
        ],
      }

      const res = validateBackupData(badAbsences)
      assert.strictEqual(res.isValid, false)
      assert.strictEqual(res.errors.length >= 2, true)
      assert.strictEqual(
        res.errors.some((e) => e.includes('cannot be earlier than')),
        true,
      )
      assert.strictEqual(
        res.errors.some((e) => e.includes('Missing required "startDate"')),
        true,
      )
    })

    it('should validate absence record id format and detect empty or invalid types', () => {
      const validAbsences = {
        absences: [
          {
            id: 'abs_12345',
            startDate: '2023-08-01',
            endDate: '2023-08-10',
            dest: 'Spain',
          },
          {
            id: 999,
            startDate: '2023-09-01',
            endDate: '2023-09-10',
            dest: 'Japan',
          },
        ],
      }
      const validRes = validateBackupData(validAbsences)
      assert.strictEqual(validRes.isValid, true)

      const badIdAbsences = {
        absences: [
          {
            id: '',
            startDate: '2023-08-01',
            endDate: '2023-08-10',
            dest: 'Spain',
          },
          {
            id: { invalid: 'object' },
            startDate: '2023-09-01',
            endDate: '2023-09-10',
            dest: 'Japan',
          },
        ],
      }
      const badRes = validateBackupData(badIdAbsences)
      assert.strictEqual(badRes.isValid, false)
      assert.strictEqual(
        badRes.errors.some((e) => e.includes('"id" cannot be empty')),
        true,
      )
      assert.strictEqual(
        badRes.errors.some((e) => e.includes('Invalid "id"')),
        true,
      )
    })

    it('should detect address history date errors and handle unknown housingStatus with warnings', () => {
      const badAddress = {
        documents: {
          addressHistory: [
            {
              addressLine1: 'Baker Street',
              startDate: '2024-05-10',
              endDate: '2024-05-01', // End before start
              housingStatus: 'custom_status', // Unknown enum
            },
          ],
        },
      }

      const res = validateBackupData(badAddress)
      assert.strictEqual(res.isValid, false)
      assert.strictEqual(
        res.errors.some((e) => e.includes('cannot be earlier than')),
        true,
      )
      assert.strictEqual(
        res.warnings.some((w) => w.includes('housingStatus')),
        true,
      )
    })

    it('should detect invalid test dates in lifeInUk and englishTest objects', () => {
      const badQuals = {
        documents: {
          lifeInUk: { status: 'passed', testDate: 'invalid-date' },
          englishTest: { status: 'passed', testDate: '2024-00-00' },
        },
      }

      const res = validateBackupData(badQuals)
      assert.strictEqual(res.isValid, false)
      assert.strictEqual(res.errors.length, 2)
      assert.strictEqual(res.errors[0].includes('lifeInUk'), true)
      assert.strictEqual(res.errors[1].includes('englishTest'), true)
    })

    it('should accept legacy b1_selt and expanded English types and warn on invalid level', () => {
      for (const type of [
        'b1_selt',
        'selt',
        'uk_degree',
        'enic_statement',
        'uk_school',
        'previous_visa',
        'exempt',
      ]) {
        const okRes = validateBackupData({
          documents: {
            englishTest: { type, level: 'B2', status: 'passed' },
          },
        })
        assert.strictEqual(okRes.isValid, true)
        assert.strictEqual(okRes.warnings.length, 0, `Unexpected warning for type ${type}`)
      }

      const badLevelRes = validateBackupData({
        documents: {
          englishTest: { type: 'selt', level: 'C9', status: 'passed' },
        },
      })
      assert.strictEqual(badLevelRes.isValid, true)
      assert.strictEqual(
        badLevelRes.warnings.some((w) => w.includes('Unknown level "C9"')),
        true,
      )
    })

    it('should accept verified checklist status without warnings and catch whitespace-padded inverted dates', () => {
      const verifiedRes = validateBackupData({
        documents: {
          residenceChecklist: {
            1: [{ id: 'year_1_council_tax', status: 'verified', importance: 'essential' }],
          },
        },
      })
      assert.strictEqual(verifiedRes.isValid, true)
      assert.strictEqual(verifiedRes.warnings.length, 0)

      const paddedInverted = validateBackupData({
        absences: [{ startDate: ' 2024-06-10 ', endDate: ' 2024-06-01 ' }],
        documents: {
          addressHistory: [{ startDate: ' 2024-06-10 ', endDate: ' 2024-06-01 ' }],
        },
      })
      assert.strictEqual(paddedInverted.isValid, false)
      assert.strictEqual(paddedInverted.errors.length, 2)
    })
  })

  describe('validateZipManifest Enforcement', () => {
    it('should validate valid manifest entry array', () => {
      const manifest = [
        {
          id: 'f1',
          name: 'passport.pdf',
          folderId: 'year_1',
          size: 1024,
          zipPath: 'year_1/passport.pdf',
        },
      ]
      const res = validateZipManifest(manifest)
      assert.strictEqual(res.isValid, true)
      assert.strictEqual(res.errors.length, 0)
    })

    it('should reject non-array or invalid manifest entries', () => {
      assert.strictEqual(validateZipManifest('not-an-array').isValid, false)

      const badManifest = [{ id: 'f1', name: 12345, size: -50 }]
      const res = validateZipManifest(badManifest)
      assert.strictEqual(res.isValid, false)
      assert.strictEqual(res.errors.length >= 2, true)
    })

    it('should reject path traversal, unsafe folderId, oversize file, and invalid linkedAddressId', () => {
      const cases = [
        { name: 'a.pdf', zipPath: '../a.pdf' },
        { name: 'a.pdf', zipPath: '/abs/a.pdf' },
        { name: 'a.pdf', zipPath: 'year_1\\a.pdf' },
        { name: 'a.pdf', folderId: '../x', zipPath: 'other/a.pdf' },
        { name: '..', zipPath: 'other/a.pdf' },
        { name: 'a/b.pdf', zipPath: 'other/a.pdf' },
        { name: 'big.pdf', size: 11 * 1024 * 1024, zipPath: 'other/big.pdf' },
        { name: 'nan.pdf', size: Number.NaN, zipPath: 'other/nan.pdf' },
        { name: 'inf.pdf', size: Number.POSITIVE_INFINITY, zipPath: 'other/inf.pdf' },
        { name: 'bad_addr.pdf', linkedAddressId: 12345, zipPath: 'addresses/bad_addr.pdf' },
      ]

      for (const entry of cases) {
        const res = validateZipManifest([entry])
        assert.strictEqual(
          res.isValid,
          false,
          `Expected manifest entry ${JSON.stringify(entry)} to fail`,
        )
      }

      const validWithAddr = validateZipManifest([
        {
          name: 'tenancy.pdf',
          folderId: 'addresses',
          size: 2048,
          zipPath: 'addresses/tenancy.pdf',
          linkedAddressId: 'addr_123',
        },
        {
          name: 'report..final.pdf',
          folderId: 'other',
          size: 1024,
          zipPath: 'other/report..final.pdf',
        },
        {
          name: 'unlinked.pdf',
          folderId: 'other',
          size: 512,
          zipPath: 'other/unlinked.pdf',
          linkedAddressId: null,
        },
      ])
      assert.strictEqual(validWithAddr.isValid, true)
      assert.strictEqual(validWithAddr.errors.length, 0)
    })
  })

  describe('Strict Schema Enforcement in parseYAML', () => {
    it('should parse valid YAML content seamlessly', () => {
      const validYaml = `
visa_start_date: '2021-06-01'
absences:
  - startDate: '2022-07-01'
    endDate: '2022-07-15'
    dest: 'Italy'
`
      const parsed = parseYAML(validYaml)
      assert.strictEqual(parsed.visa_start_date, '2021-06-01')
      assert.strictEqual(parsed.absences.length, 1)
    })

    it('should throw explicit validation error when parsing invalid YAML data in strict mode', () => {
      const invalidYaml = `
visa_start_date: '2021-99-99'
absences:
  - startDate: '2022-07-15'
    endDate: '2022-07-01'
`
      assert.throws(() => parseYAML(invalidYaml), /Validation error in import payload/)
    })
  })

  describe('Absence Editor Stop Min Dates & Order Validation', () => {
    describe('toValidUTCDateStr', () => {
      it('should return canonical YYYY-MM-DD for valid and whitespace-padded date strings', () => {
        assert.strictEqual(toValidUTCDateStr('2022-07-05'), '2022-07-05')
        assert.strictEqual(toValidUTCDateStr(' 2022-07-05 '), '2022-07-05')
      })

      it('should reject non-string inputs including Date objects', () => {
        assert.strictEqual(toValidUTCDateStr(new Date('2022-07-05T00:00:00Z')), '')
        assert.strictEqual(toValidUTCDateStr(new Date('0050-07-01T00:00:00Z')), '')
        assert.strictEqual(toValidUTCDateStr(null), '')
        assert.strictEqual(toValidUTCDateStr(undefined), '')
        assert.strictEqual(toValidUTCDateStr(123), '')
      })

      it('should reject malformed, non-padded, trailing-junk, invalid calendar, and non-4-digit-year strings', () => {
        assert.strictEqual(toValidUTCDateStr('not-a-date'), '')
        assert.strictEqual(toValidUTCDateStr('2022-7-5'), '')
        assert.strictEqual(toValidUTCDateStr('2022-07-05Tgarbage'), '')
        assert.strictEqual(toValidUTCDateStr('2023-02-29'), '')
        assert.strictEqual(toValidUTCDateStr('0050-07-01'), '')
        assert.strictEqual(toValidUTCDateStr('0203-07-01'), '')
        assert.strictEqual(toValidUTCDateStr('10000-01-01'), '')
      })
    })

    describe('getStopMinDates', () => {
      it('should return empty array for empty or non-array inputs', () => {
        assert.deepStrictEqual(getStopMinDates([]), [])
        assert.deepStrictEqual(getStopMinDates(null), [])
        assert.deepStrictEqual(getStopMinDates(undefined), [])
      })

      it('should leave departure unconstrained even when key dates are set', () => {
        const stops = [{ date: '' }, { date: '' }]
        const result = getStopMinDates(stops, {
          visaStartDate: '2021-06-01',
          ukArrivalDate: '2021-06-15',
        })
        assert.strictEqual(result[0], '')
        assert.strictEqual(result[1], '2021-06-15')
      })

      it('should return unconstrained stops when neither stops nor key dates are set', () => {
        assert.deepStrictEqual(getStopMinDates([{ date: '' }, { date: '' }]), ['', ''])
      })

      it('should fall back to visaStartDate, ukArrivalDate, or max of both', () => {
        const stops = [{ date: '' }, { date: '' }]
        assert.deepStrictEqual(getStopMinDates(stops, { visaStartDate: '2021-06-01' }), [
          '',
          '2021-06-01',
        ])
        assert.deepStrictEqual(getStopMinDates(stops, { ukArrivalDate: '2021-06-15' }), [
          '',
          '2021-06-15',
        ])
        assert.deepStrictEqual(
          getStopMinDates(stops, {
            visaStartDate: '2021-06-01',
            ukArrivalDate: '2021-06-15',
          }),
          ['', '2021-06-15'],
        )
        assert.deepStrictEqual(
          getStopMinDates(stops, {
            visaStartDate: '2021-07-01',
            ukArrivalDate: '2021-06-15',
          }),
          ['', '2021-07-01'],
        )
      })

      it('should chain sequentially across multi-stop trips including same-day dates', () => {
        const stops = [
          { date: '2022-07-01' },
          { date: '2022-07-01' },
          { date: '2022-07-05' },
          { date: '2022-07-10' },
        ]
        assert.deepStrictEqual(
          getStopMinDates(stops, {
            visaStartDate: '2021-06-01',
            ukArrivalDate: '2021-06-15',
          }),
          ['', '2022-07-01', '2022-07-01', '2022-07-05'],
        )
      })

      it('should cascade across blank intermediate stops from the latest filled preceding stop', () => {
        const stops = [{ date: '2022-07-01' }, { date: '' }, { date: '' }]
        assert.deepStrictEqual(getStopMinDates(stops), ['', '2022-07-01', '2022-07-01'])
      })

      it('should keep downstream min at the max of all preceding filled dates when earlier stops are out of order', () => {
        const stops = [{ date: '2022-07-10' }, { date: '2022-07-05' }, { date: '' }]
        assert.deepStrictEqual(getStopMinDates(stops), ['', '2022-07-10', '2022-07-10'])
      })

      it('should clamp downstream min to key-date floor when departure is earlier than floor', () => {
        const stops = [{ date: '2021-01-01' }, { date: '' }, { date: '' }]
        assert.deepStrictEqual(
          getStopMinDates(stops, {
            visaStartDate: '2021-06-01',
            ukArrivalDate: '2021-06-15',
          }),
          ['', '2021-06-15', '2021-06-15'],
        )
      })

      it('should safely ignore malformed date strings', () => {
        const stops = [{ date: 'not-a-date' }, { date: '2022-07-05' }, { date: '' }]
        assert.deepStrictEqual(
          getStopMinDates(stops, {
            visaStartDate: '2021-13-40',
            ukArrivalDate: '2021-06-15',
          }),
          ['', '2021-06-15', '2022-07-05'],
        )
      })

      it('should normalize whitespace-padded valid dates to canonical YYYY-MM-DD', () => {
        const stops = [{ date: ' 2022-07-05 ' }, { date: '' }]
        assert.deepStrictEqual(
          getStopMinDates(stops, {
            visaStartDate: ' 2021-06-01 ',
          }),
          ['', '2022-07-05'],
        )
      })

      it('should ignore non-4-digit years (e.g. mid-keystroke 3-digit or 5-digit years)', () => {
        assert.deepStrictEqual(
          getStopMinDates([{ date: '0203-07-01' }, { date: '10000-01-01' }, { date: '' }], {
            visaStartDate: '2021-06-01',
          }),
          ['', '2021-06-01', '2021-06-01'],
        )
      })

      it('should reject non-padded or trailing-junk date strings', () => {
        assert.deepStrictEqual(
          getStopMinDates([{ date: '2022-7-5' }, { date: '2022-07-05Tgarbage' }, { date: '' }], {
            visaStartDate: '2021-06-01',
          }),
          ['', '2021-06-01', '2021-06-01'],
        )
      })
    })

    describe('hasStopDateOrderError', () => {
      it('should return false for strictly increasing dates', () => {
        assert.strictEqual(
          hasStopDateOrderError([
            { date: '2022-07-01' },
            { date: '2022-07-05' },
            { date: '2022-07-10' },
          ]),
          false,
        )
      })

      it('should allow same-day day-trips and same-day intermediate stops', () => {
        assert.strictEqual(
          hasStopDateOrderError([{ date: '2022-07-10' }, { date: '2022-07-10' }]),
          false,
        )
        assert.strictEqual(
          hasStopDateOrderError([
            { date: '2022-07-10' },
            { date: '2022-07-10' },
            { date: '2022-07-10' },
          ]),
          false,
        )
      })

      it('should return true for adjacent out-of-order dates', () => {
        assert.strictEqual(
          hasStopDateOrderError([
            { date: '2022-07-10' },
            { date: '2022-07-05' },
            { date: '2022-07-12' },
          ]),
          true,
        )
      })

      it('should return true for non-adjacent out-of-order dates across blank intermediate stops', () => {
        assert.strictEqual(
          hasStopDateOrderError([
            { date: '2022-07-01' },
            { date: '2022-07-15' },
            { date: '' },
            { date: '2022-07-10' },
          ]),
          true,
        )
      })

      it('should return false for empty, non-array, or single-stop inputs', () => {
        assert.strictEqual(hasStopDateOrderError([]), false)
        assert.strictEqual(hasStopDateOrderError(null), false)
        assert.strictEqual(hasStopDateOrderError(undefined), false)
        assert.strictEqual(hasStopDateOrderError([{ date: '2022-07-01' }]), false)
      })

      it('should skip malformed date strings deterministically regardless of position', () => {
        assert.strictEqual(
          hasStopDateOrderError([{ date: '2022-07-01' }, { date: 'not-a-date' }]),
          false,
        )
        assert.strictEqual(
          hasStopDateOrderError([{ date: 'not-a-date' }, { date: '2022-07-05' }]),
          false,
        )
        assert.strictEqual(
          hasStopDateOrderError([
            { date: '2022-07-10' },
            { date: 'not-a-date' },
            { date: '2022-07-05' },
          ]),
          true,
        )
      })

      it('should compare whitespace-padded dates canonically', () => {
        assert.strictEqual(
          hasStopDateOrderError([{ date: ' 2022-07-05 ' }, { date: '2022-07-01' }]),
          true,
        )
        assert.strictEqual(
          hasStopDateOrderError([{ date: ' 2022-07-01 ' }, { date: '2022-07-01' }]),
          false,
        )
      })

      it('should ignore non-4-digit years without false chronological order errors', () => {
        assert.strictEqual(
          hasStopDateOrderError([{ date: '0203-07-01' }, { date: '2022-07-01' }]),
          false,
        )
        assert.strictEqual(
          hasStopDateOrderError([{ date: '2022-07-01' }, { date: '10000-01-01' }]),
          false,
        )
      })

      it('should reject non-padded or trailing-junk date strings consistently', () => {
        assert.strictEqual(
          hasStopDateOrderError([{ date: '2022-07-10' }, { date: '2022-7-5' }]),
          false,
        )
        assert.strictEqual(
          hasStopDateOrderError([{ date: '2022-07-10' }, { date: '2022-07-05Tgarbage' }]),
          false,
        )
      })
    })

    describe('hasInvalidStopDate', () => {
      it('should return false for empty, non-array, or blank stop entries', () => {
        assert.strictEqual(hasInvalidStopDate([]), false)
        assert.strictEqual(hasInvalidStopDate(null), false)
        assert.strictEqual(hasInvalidStopDate(undefined), false)
        assert.strictEqual(hasInvalidStopDate([{ date: '' }, { date: '   ' }, {}]), false)
      })

      it('should return false for valid canonical and whitespace-padded YYYY-MM-DD dates', () => {
        assert.strictEqual(
          hasInvalidStopDate([{ date: '2022-07-01' }, { date: ' 2022-07-05 ' }]),
          false,
        )
      })

      it('should return true for malformed, non-padded, trailing-junk, or non-4-digit-year stop dates', () => {
        assert.strictEqual(hasInvalidStopDate([{ date: 'not-a-date' }]), true)
        assert.strictEqual(hasInvalidStopDate([{ date: '2023-02-29' }]), true)
        assert.strictEqual(hasInvalidStopDate([{ date: '2022-7-5' }]), true)
        assert.strictEqual(hasInvalidStopDate([{ date: '2022-07-05Tgarbage' }]), true)
        assert.strictEqual(hasInvalidStopDate([{ date: '0203-07-01' }]), true)
        assert.strictEqual(hasInvalidStopDate([{ date: '10000-01-01' }]), true)
      })
    })
  })
})
