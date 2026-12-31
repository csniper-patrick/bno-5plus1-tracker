import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill window for Node.js test environment before importing fake-indexeddb
if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis
}

import 'fake-indexeddb/auto'
import JSZip from 'jszip'
import { stringify } from 'yaml'
import { setActivePinia, createPinia } from 'pinia'

import {
  computeSha256Hex,
  computeSha256HexFallback,
  toCanonicalBlobId,
  isCanonicalBlobId,
} from '../src/utils/hash.js'
import {
  resolveUniqueFilename,
  normalizeAllowedMimeType,
  sanitizeVaultLinksForProfile,
  isSafeZipRelativePath,
} from '../src/utils/vault.js'
import { DOCUMENTS_STORAGE_KEY, VAULT_MIGRATED_KEY } from '../src/constants/storageKeys.js'
import { VAULT_ERROR_CODES } from '../src/constants/documents.js'
import * as dbService from '../src/services/dbService.js'
import * as fileStorage from '../src/services/fileStorageService.js'
import * as vaultService from '../src/services/vaultService.js'
import * as profileService from '../src/services/profileService.js'
import { exportZipBackup, importZipBackup } from '../src/services/zipService.js'
import { importBackup } from '../src/services/backupService.js'
import { useAbsentsStore } from '../src/stores/absents.js'
import { useDocumentsStore } from '../src/stores/documents.js'
import { useProfilesStore } from '../src/stores/profiles.js'
import { enc, makeFile } from './helpers/fixtures.js'

async function resetEnv() {
  dbService.resetDBCache()
  await dbService.clear()
  await fileStorage.clearFiles()
  setActivePinia(createPinia())
}

describe('Per-Profile Document Vault & Cross-Profile Sharing', () => {
  beforeEach(async () => {
    await resetEnv()
  })

  // ── 1. SHA-256 & Pure-JS Fallback ──────────────────────────────────────────
  describe('1. SHA-256 & Pure-JS Fallback (src/utils/hash.js)', () => {
    it('matches exact NIST vectors across 0, 3, 55, 56, 64-byte boundaries and >128 KB buffer', async () => {
      const vectors = [
        {
          label: '0-byte empty input',
          bytes: new Uint8Array(0),
          expected: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        },
        {
          label: '"abc"',
          bytes: enc('abc'),
          expected: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        },
        {
          label: '55-byte boundary',
          bytes: enc('a'.repeat(55)),
          expected: '9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318',
        },
        {
          label: '56-byte boundary',
          bytes: enc('b'.repeat(56)),
          expected: 'a5fc6e203a4c2b657d0d153885932414b2ffc6a93f0f8bf8b3183315e5a7212c',
        },
        {
          label: '64-byte block boundary',
          bytes: enc('c'.repeat(64)),
          expected: '52b6419d27bd7f547cee3b92f8c17a908b8a49601ecbec161e5030de1dfe9e0a',
        },
      ]

      for (const v of vectors) {
        const webCryptoHex = await computeSha256Hex(v.bytes)
        const fallbackHex = computeSha256HexFallback(v.bytes)
        assert.strictEqual(fallbackHex, v.expected, `Fallback mismatch for ${v.label}`)
        assert.strictEqual(webCryptoHex, v.expected, `Web Crypto mismatch for ${v.label}`)
        assert.strictEqual(webCryptoHex, fallbackHex, `Parity mismatch for ${v.label}`)
      }

      // >128 KB deterministic binary buffer
      const big = new Uint8Array(140 * 1024)
      for (let i = 0; i < big.length; i++) {
        big[i] = (i * 31 + 17) & 0xff
      }
      const bigWeb = await computeSha256Hex(big)
      const bigFallback = computeSha256HexFallback(big)
      assert.strictEqual(bigWeb, bigFallback)
      assert.match(bigWeb, /^[0-9a-f]{64}$/)
    })

    it('falls back cleanly when globalThis.crypto lacks subtle or throws', async () => {
      const sample = enc('fallback test payload')
      const expected = computeSha256HexFallback(sample)
      const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')

      try {
        Object.defineProperty(globalThis, 'crypto', {
          value: {},
          configurable: true,
        })
        assert.strictEqual(await computeSha256Hex(sample), expected)

        Object.defineProperty(globalThis, 'crypto', {
          value: {
            subtle: {
              async digest() {
                throw new Error('Insecure context')
              },
            },
          },
          configurable: true,
        })
        assert.strictEqual(await computeSha256Hex(sample), expected)
      } finally {
        if (originalDescriptor) {
          Object.defineProperty(globalThis, 'crypto', originalDescriptor)
        }
      }
    })

    it('produces and validates canonical sha256_<64-hex> blob IDs', async () => {
      const id = await toCanonicalBlobId(enc('abc'))
      assert.strictEqual(
        id,
        'sha256_ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      )
      assert.strictEqual(isCanonicalBlobId(id), true)
      assert.strictEqual(isCanonicalBlobId('file_123_abc'), false)
      assert.strictEqual(isCanonicalBlobId('sha256_short'), false)
      assert.strictEqual(isCanonicalBlobId(`sha256_${'A'.repeat(64)}`), false)
      assert.strictEqual(isCanonicalBlobId(null), false)
    })
  })

  // ── 2. Pure Vault Utilities ────────────────────────────────────────────────
  describe('2. Pure Vault Utilities (src/utils/vault.js)', () => {
    it('resolveUniqueFilename handles case-insensitive matches, sequential suffixes, extensionless, dotfiles, and multi-dot names', () => {
      const existing = [
        { name: 'P60.pdf' },
        { name: 'README' },
        { name: '.env' },
        { name: 'a.b.pdf' },
      ]

      assert.strictEqual(resolveUniqueFilename('p60.pdf', existing), 'p60 (2).pdf')
      assert.strictEqual(
        resolveUniqueFilename('p60.pdf', [...existing, { name: 'p60 (2).pdf' }]),
        'p60 (3).pdf',
      )
      assert.strictEqual(resolveUniqueFilename('readme', existing), 'readme (2)')
      assert.strictEqual(resolveUniqueFilename('.env', existing), '.env (2)')
      assert.strictEqual(resolveUniqueFilename('a.b.pdf', existing), 'a.b (2).pdf')
      assert.strictEqual(resolveUniqueFilename('unique.txt', existing), 'unique.txt')
    })

    it('normalizeAllowedMimeType allows safe types, infers from extension, and downgrades active content', () => {
      assert.strictEqual(normalizeAllowedMimeType('application/pdf', 'doc.pdf'), 'application/pdf')
      assert.strictEqual(normalizeAllowedMimeType('image/jpeg', 'pic.jpg'), 'image/jpeg')
      assert.strictEqual(normalizeAllowedMimeType('image/png', 'pic.png'), 'image/png')
      assert.strictEqual(normalizeAllowedMimeType('image/webp', 'pic.webp'), 'image/webp')
      assert.strictEqual(normalizeAllowedMimeType('image/heic', 'pic.heic'), 'image/heic')
      assert.strictEqual(normalizeAllowedMimeType('image/heif', 'pic.heif'), 'image/heif')
      assert.strictEqual(
        normalizeAllowedMimeType('text/plain; charset=utf-8', 'n.txt'),
        'text/plain',
      )

      // Infer from extension when empty or octet-stream
      assert.strictEqual(normalizeAllowedMimeType('', 'bill.PDF'), 'application/pdf')
      assert.strictEqual(
        normalizeAllowedMimeType('application/octet-stream', 'photo.heic'),
        'image/heic',
      )
      assert.strictEqual(normalizeAllowedMimeType('', 'notes.txt'), 'text/plain')

      // Downgrade active content types
      assert.strictEqual(
        normalizeAllowedMimeType('text/html', 'evil.html'),
        'application/octet-stream',
      )
      assert.strictEqual(
        normalizeAllowedMimeType('text/html', 'fake.pdf'),
        'application/octet-stream',
      )
      assert.strictEqual(
        normalizeAllowedMimeType('image/svg+xml', 'xss.svg'),
        'application/octet-stream',
      )
    })

    it('sanitizeVaultLinksForProfile preserves built-in checklist links and strips invalid custom/address links', () => {
      const entries = [
        {
          id: 'sha256_' + '1'.repeat(64),
          name: 'council.pdf',
          linkedYear: 1,
          linkedItemId: 'year_1_council_tax',
          linkedAddressId: null,
        },
        {
          id: 'sha256_' + '2'.repeat(64),
          name: 'custom_ok.pdf',
          linkedYear: 2,
          linkedItemId: 'custom_valid',
          linkedAddressId: null,
        },
        {
          id: 'sha256_' + '3'.repeat(64),
          name: 'custom_missing.pdf',
          linkedYear: 2,
          linkedItemId: 'custom_gone',
          linkedAddressId: null,
        },
        {
          id: 'sha256_' + '4'.repeat(64),
          name: 'addr_ok.pdf',
          linkedYear: null,
          linkedItemId: null,
          linkedAddressId: 'addr_1',
        },
        {
          id: 'sha256_' + '5'.repeat(64),
          name: 'addr_missing.pdf',
          linkedYear: null,
          linkedItemId: null,
          linkedAddressId: 'addr_999',
        },
      ]

      const sanitized = sanitizeVaultLinksForProfile(entries, {
        residenceChecklist: {
          2: [{ id: 'custom_valid', title: 'Custom' }],
        },
        addressHistory: [{ id: 'addr_1', addressLine1: '1 High St' }],
      })

      assert.strictEqual(sanitized[0].linkedYear, 1)
      assert.strictEqual(sanitized[0].linkedItemId, 'year_1_council_tax')

      assert.strictEqual(sanitized[1].linkedYear, 2)
      assert.strictEqual(sanitized[1].linkedItemId, 'custom_valid')

      assert.strictEqual(sanitized[2].linkedYear, null)
      assert.strictEqual(sanitized[2].linkedItemId, null)

      assert.strictEqual(sanitized[3].linkedAddressId, 'addr_1')
      assert.strictEqual(sanitized[4].linkedAddressId, null)
    })

    it('isSafeZipRelativePath rejects traversal, absolute, backslash, drive-letter, and null-byte paths', () => {
      assert.strictEqual(isSafeZipRelativePath('year_1/tax.pdf'), true)
      assert.strictEqual(isSafeZipRelativePath('addresses/my lease (2).pdf'), true)

      assert.strictEqual(isSafeZipRelativePath('../a.pdf'), false)
      assert.strictEqual(isSafeZipRelativePath('year_1/../a.pdf'), false)
      assert.strictEqual(isSafeZipRelativePath('/etc/passwd'), false)
      assert.strictEqual(isSafeZipRelativePath('year_1\\a.pdf'), false)
      assert.strictEqual(isSafeZipRelativePath('C:/foo/bar.pdf'), false)
      assert.strictEqual(isSafeZipRelativePath('year_1/tax.pdf\0.png'), false)
      assert.strictEqual(isSafeZipRelativePath(''), false)
      assert.strictEqual(isSafeZipRelativePath(null), false)
    })
  })

  // ── 3. One-Time Upgrade Migration & Re-Keying ──────────────────────────────
  describe('3. One-Time Upgrade Migration & Re-Keying', () => {
    it('migrates localStorage first, re-keys and dedupes legacy blobs, drops 0-byte rows, isolates profiles with zero state bleed, and is idempotent', async () => {
      const originalLS = globalThis.localStorage
      const lsStore = new Map()
      const mockLS = {
        getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
        setItem: (k, v) => lsStore.set(k, String(v)),
        removeItem: (k) => lsStore.delete(k),
      }
      globalThis.localStorage = mockLS

      try {
        const mainId = profileService.DEFAULT_PROFILE_ID
        const spouseId = 'profile_spouse_legacy'

        // Seed legacy documents in localStorage (NOT yet in IndexedDB app_state)
        lsStore.set(
          DOCUMENTS_STORAGE_KEY,
          JSON.stringify({
            lifeInUk: {
              status: 'passed',
              testDate: '2024-01-10',
              urn: 'LITUK-MAIN',
              testCenter: 'London',
              notes: '',
            },
            nationalInsurance: { number: 'QQ 12 34 56 A', status: 'received', notes: 'Main NI' },
            residenceChecklist: {
              1: [
                {
                  id: 'custom_main_1',
                  title: 'Main Custom Evidence',
                  isCustom: true,
                  status: 'collected',
                },
              ],
            },
            addressHistory: [
              {
                id: 'addr_1',
                addressLine1: '10 Main Road',
                startDate: '2021-06-01',
                isCurrent: true,
              },
            ],
          }),
        )

        // Seed 2 profiles: Main Applicant active, Spouse untouched (documents: null)
        await dbService.setItems({
          [profileService.ACTIVE_PROFILE_KEY]: mainId,
          [profileService.PROFILES_META_KEY]: [
            { id: mainId, name: 'Main Applicant', avatarColor: '#1976D2' },
            { id: spouseId, name: 'Spouse', avatarColor: '#E91E63' },
          ],
          [profileService.PROFILES_DATA_KEY]: {
            [spouseId]: {
              absences: [],
              visaStartDate: '',
              visaExpiryDate: '',
              ukArrivalDate: '',
              ilrApprovedDate: '',
              documents: null,
            },
          },
        })

        // Seed legacy file_... blobs: 2 byte-identical blobs (different links), 1 address-linked, 1 custom-linked, 1 0-byte corrupted
        const dupBytes = enc('identical council tax PDF bytes').buffer
        const addrBytes = enc('tenancy agreement bytes').buffer
        const customBytes = enc('custom evidence bytes').buffer

        await fileStorage.saveFile({
          id: 'file_dup_a',
          name: 'council_tax.pdf',
          folderId: 'year_1',
          mimeType: 'application/pdf',
          size: dupBytes.byteLength,
          data: dupBytes,
          uploadedAt: '2023-05-01T00:00:00.000Z',
          notes: '',
          linkedYear: null,
          linkedItemId: null,
          linkedAddressId: null,
        })
        await fileStorage.saveFile({
          id: 'file_dup_b',
          name: 'council_tax_copy.pdf',
          folderId: 'year_1',
          mimeType: 'application/pdf',
          size: dupBytes.byteLength,
          data: dupBytes,
          uploadedAt: '2023-06-01T00:00:00.000Z',
          notes: 'Merged note',
          linkedYear: 1,
          linkedItemId: 'year_1_council_tax',
          linkedAddressId: null,
        })
        await fileStorage.saveFile({
          id: 'file_addr',
          name: 'lease.pdf',
          folderId: 'addresses',
          mimeType: 'application/pdf',
          size: addrBytes.byteLength,
          data: addrBytes,
          uploadedAt: '2023-07-01T00:00:00.000Z',
          linkedAddressId: 'addr_1',
        })
        await fileStorage.saveFile({
          id: 'file_custom',
          name: 'custom.pdf',
          folderId: 'year_1',
          mimeType: 'application/pdf',
          size: customBytes.byteLength,
          data: customBytes,
          uploadedAt: '2023-08-01T00:00:00.000Z',
          linkedYear: 1,
          linkedItemId: 'custom_main_1',
        })
        await fileStorage.saveFile({
          id: 'file_zero',
          name: 'broken.pdf',
          folderId: 'other',
          mimeType: 'application/pdf',
          size: 0,
          data: new ArrayBuffer(0),
          uploadedAt: '2023-09-01T00:00:00.000Z',
        })

        // Run bootstrap
        await profileService.bootstrapProfilesAndVault()

        // localStorage key must have been migrated and removed before vault migration
        assert.strictEqual(lsStore.has(DOCUMENTS_STORAGE_KEY), false)
        assert.strictEqual(await dbService.getItem(VAULT_MIGRATED_KEY), true)

        // All legacy keys deleted and replaced by 3 canonical SHA-256 keys (dup deduped, 0-byte dropped)
        const keysAfter = await fileStorage.getAllBlobKeys()
        assert.strictEqual(keysAfter.length, 3)
        for (const k of keysAfter) {
          assert.strictEqual(isCanonicalBlobId(k), true, `Expected canonical ID, got ${k}`)
        }

        // Main Applicant vault keeps built-in, address, and custom links
        const mainDocs = await dbService.getItem(DOCUMENTS_STORAGE_KEY)
        assert.strictEqual(mainDocs.vaultFiles.length, 3)
        const mainDup = mainDocs.vaultFiles.find((f) => f.name === 'council_tax.pdf')
        assert.strictEqual(mainDup.linkedYear, 1)
        assert.strictEqual(mainDup.linkedItemId, 'year_1_council_tax')
        assert.strictEqual(mainDup.notes, 'Merged note')
        assert.strictEqual(mainDup.uploadedAt, '2023-05-01T00:00:00.000Z')

        const mainAddr = mainDocs.vaultFiles.find((f) => f.name === 'lease.pdf')
        assert.strictEqual(mainAddr.linkedAddressId, 'addr_1')

        const mainCustom = mainDocs.vaultFiles.find((f) => f.name === 'custom.pdf')
        assert.strictEqual(mainCustom.linkedYear, 1)
        assert.strictEqual(mainCustom.linkedItemId, 'custom_main_1')

        // Spouse vault keeps built-in link, strips invalid address & custom links
        const profilesData = await dbService.getItem(profileService.PROFILES_DATA_KEY)
        const spouseVault = profilesData[spouseId].documents.vaultFiles
        assert.strictEqual(spouseVault.length, 3)
        const spouseDup = spouseVault.find((f) => f.name === 'council_tax.pdf')
        assert.strictEqual(spouseDup.linkedYear, 1)
        assert.strictEqual(spouseDup.linkedItemId, 'year_1_council_tax')

        const spouseAddr = spouseVault.find((f) => f.name === 'lease.pdf')
        assert.strictEqual(spouseAddr.linkedAddressId, null)

        const spouseCustom = spouseVault.find((f) => f.name === 'custom.pdf')
        assert.strictEqual(spouseCustom.linkedYear, null)
        assert.strictEqual(spouseCustom.linkedItemId, null)

        // Store-level switch to Spouse resets all sections (zero state bleed)
        const profilesStore = useProfilesStore()
        const absentsStore = useAbsentsStore()
        const docsStore = useDocumentsStore()
        await profilesStore.initStore()
        await absentsStore.initStore()
        await docsStore.initStore()
        assert.strictEqual(docsStore.lifeInUk.status, 'passed')
        assert.strictEqual(docsStore.addressHistory.length, 1)

        await profilesStore.switchProfile(spouseId)
        assert.strictEqual(docsStore.lifeInUk.status, 'not_started')
        assert.strictEqual(docsStore.nationalInsurance.number, '')
        assert.strictEqual(docsStore.addressHistory.length, 0)
        assert.strictEqual(
          docsStore.residenceChecklist[1].some((i) => i.id === 'custom_main_1'),
          false,
        )
        assert.strictEqual(docsStore.uploadedFiles.length, 3)

        // Re-running migration is a no-op
        const rerun = await vaultService.migrateVaultToPerProfile()
        assert.strictEqual(rerun.migrated, false)

        // Creating a 3rd profile starts with an empty vault
        await profilesStore.createProfile('Child', '#2E7D32')
        assert.deepStrictEqual(docsStore.uploadedFiles, [])
      } finally {
        globalThis.localStorage = originalLS
      }
    })
  })

  // ── 4. Per-Profile Isolation, Duplicate Blocking & Self-Healing Re-Upload ──
  describe('4. Per-Profile Isolation, Duplicate Blocking & Self-Healing Re-Upload', () => {
    it('isolates vaults per profile, blocks empty/duplicate uploads, and self-heals missing blobs', async () => {
      const profilesStore = useProfilesStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await docsStore.initStore()

      // Profile A uploads p60.pdf
      const mainId = profilesStore.activeProfileId
      const uploadedA = await docsStore.uploadFile(makeFile('Profile A P60', 'p60.pdf'), 'year_1', {
        notes: 'Keep this note',
        linkedYear: 1,
        linkedItemId: 'year_1_p60_employment',
      })
      assert.strictEqual(isCanonicalBlobId(uploadedA.id), true)
      assert.strictEqual(docsStore.uploadedFiles.length, 1)

      // 0-byte upload rejected
      await assert.rejects(
        () => docsStore.uploadFile(makeFile(new Uint8Array(0), 'empty.pdf'), 'other'),
        (err) => err.code === 'FILE_EMPTY',
      )

      // Duplicate filename rejected BEFORE reading bytes / hashing
      const unhashedDup = {
        name: 'p60.pdf',
        size: 15,
        type: 'application/pdf',
        arrayBuffer: async () => {
          throw new Error('should not read bytes before filename check')
        },
      }
      await assert.rejects(
        () => docsStore.uploadFile(unhashedDup, 'year_1'),
        (err) => err.code === 'DUPLICATE_FILENAME' && err.existingName === 'p60.pdf',
      )

      // Duplicate content under different filename rejected
      await assert.rejects(
        () => docsStore.uploadFile(makeFile('Profile A P60', 'p60_copy.pdf'), 'year_2'),
        (err) => err.code === 'DUPLICATE_CONTENT' && err.existingName === 'p60.pdf',
      )

      // Switch to Profile B -> sees 0 files, cannot read Profile A's blob via getFullFileRecord, and can upload its own distinct p60.pdf
      await profilesStore.createProfile('Spouse', '#E91E63')
      assert.strictEqual(docsStore.uploadedFiles.length, 0)
      assert.strictEqual(await docsStore.getFullFileRecord(uploadedA.id), null)
      const uploadedB = await docsStore.uploadFile(makeFile('Profile B P60', 'p60.pdf'), 'year_1')
      assert.notStrictEqual(uploadedB.id, uploadedA.id)
      assert.strictEqual(docsStore.uploadedFiles.length, 1)

      // Switch back to Profile A -> assert zero IndexedDB `files` store reads during switch
      const db = await dbService.getDB()
      const origTx = db.transaction.bind(db)
      let filesStoreTxCount = 0
      db.transaction = (storeNames, mode) => {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames]
        if (names.includes(dbService.FILES_STORE)) {
          filesStoreTxCount++
        }
        return origTx(storeNames, mode)
      }
      try {
        await profilesStore.switchProfile(mainId)
      } finally {
        db.transaction = origTx
      }
      assert.strictEqual(filesStoreTxCount, 0)
      await fileStorage.deleteFile(uploadedA.id)
      assert.strictEqual(await fileStorage.hasBlob(uploadedA.id), false)

      const healed = await docsStore.uploadFile(
        makeFile('Profile A P60', 'p60_reupload.pdf'),
        'year_3',
      )
      assert.strictEqual(healed.healed, true)
      assert.strictEqual(healed.id, uploadedA.id)
      assert.strictEqual(healed.notes, 'Keep this note')
      assert.strictEqual(healed.linkedYear, 1)
      assert.strictEqual(healed.linkedItemId, 'year_1_p60_employment')
      assert.strictEqual(await fileStorage.hasBlob(uploadedA.id), true)
    })
  })

  // ── 5. One-Way Cross-Profile Sharing ───────────────────────────────────────
  describe('5. One-Way Cross-Profile Sharing', () => {
    it('shares a file reference without duplicating the blob, strips links, auto-suffixes name collisions, and is idempotent', async () => {
      const profilesStore = useProfilesStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await docsStore.initStore()

      const mainId = profilesStore.activeProfileId
      const spouseMeta = await profilesStore.createProfile('Spouse', '#E91E63')
      const spouseId = spouseMeta.id

      // Profile B already has a different council_tax.pdf
      await docsStore.uploadFile(makeFile('Spouse distinct CT', 'council_tax.pdf'), 'year_2')

      // Switch to Profile A, add address, upload council_tax.pdf linked to year_2 & addr_1
      await profilesStore.switchProfile(mainId)
      const addr = docsStore.addAddress({
        addressLine1: '10 Downing St',
        startDate: '2022-01-01',
        isCurrent: true,
      })
      const sharedEntry = await docsStore.uploadFile(
        makeFile('Shared CT PDF', 'council_tax.pdf'),
        'year_2',
        { notes: 'Shared household bill', linkedYear: 2, linkedItemId: 'year_2_council_tax' },
      )
      // Also verify address link gets stripped when sharing
      await docsStore.linkFileToAddress(sharedEntry.id, addr.id)
      const entryToShare = docsStore.uploadedFiles.find((f) => f.id === sharedEntry.id)

      const blobsBefore = await fileStorage.getAllBlobKeys()
      const shareRes = await profilesStore.shareDocumentToProfiles(entryToShare, [spouseId])
      assert.strictEqual(shareRes.success, true)
      assert.strictEqual(shareRes.addedCount, 1)
      assert.strictEqual(shareRes.skippedExistingCount, 0)
      assert.strictEqual(shareRes.renamedTargets.length, 1)
      assert.strictEqual(shareRes.renamedTargets[0].name, 'council_tax (2).pdf')

      // Single blob reused (no extra blob added)
      const blobsAfter = await fileStorage.getAllBlobKeys()
      assert.strictEqual(blobsAfter.length, blobsBefore.length)

      // getProfilesSharingDocument includes Spouse
      const sharers = profilesStore.getProfilesSharingDocument(sharedEntry.id)
      assert.strictEqual(sharers.length, 1)
      assert.strictEqual(sharers[0].id, spouseId)

      // Re-sharing to Spouse is idempotent
      const reshareRes = await profilesStore.shareDocumentToProfiles(entryToShare, [spouseId])
      assert.strictEqual(reshareRes.addedCount, 0)
      assert.strictEqual(reshareRes.skippedExistingCount, 1)

      // One-way sharing cannot remove Spouse's existing entry when called with an empty target list
      const emptyShareRes = await profilesStore.shareDocumentToProfiles(entryToShare, [])
      assert.strictEqual(emptyShareRes.success, true)
      assert.strictEqual(emptyShareRes.addedCount, 0)
      assert.strictEqual(
        profilesStore.getProfilesSharingDocument(sharedEntry.id).some((p) => p.id === spouseId),
        true,
      )

      // Verify target metadata in Spouse
      await profilesStore.switchProfile(spouseId)
      const received = docsStore.uploadedFiles.find((f) => f.id === sharedEntry.id)
      assert.ok(received)
      assert.strictEqual(received.name, 'council_tax (2).pdf')
      assert.strictEqual(received.folderId, 'year_2')
      assert.strictEqual(received.notes, 'Shared household bill')
      assert.strictEqual(received.linkedYear, null)
      assert.strictEqual(received.linkedItemId, null)
      assert.strictEqual(received.linkedAddressId, null)
    })
  })

  // ── 6. Transactional Blob GC ───────────────────────────────────────────────
  describe('6. Transactional Blob GC', () => {
    it('keeps shared blobs until last reference is removed, sweeps orphans, respects migration guard, and handles duplicateProfile', async () => {
      const profilesStore = useProfilesStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await docsStore.initStore()

      const mainId = profilesStore.activeProfileId
      const spouseMeta = await profilesStore.createProfile('Spouse', '#E91E63')
      const spouseId = spouseMeta.id

      const spouseOnly = await docsStore.uploadFile(makeFile('Spouse only', 'spouse.pdf'), 'other')
      await profilesStore.switchProfile(mainId)
      const shared = await docsStore.uploadFile(makeFile('Shared doc', 'shared.pdf'), 'year_1')
      const mainOnly = await docsStore.uploadFile(makeFile('Main only', 'main.pdf'), 'year_1')

      // Share `shared` to Spouse
      await profilesStore.shareDocumentToProfiles(shared, [spouseId])

      // 1) Delete shared file in Profile A -> blob kept for Spouse
      await docsStore.deleteUploadedFile(shared.id)
      assert.strictEqual(await fileStorage.hasBlob(shared.id), true)

      // 2) resetAll() in Profile A clears Main vault and GCs mainOnly
      await docsStore.resetAll()
      assert.strictEqual(docsStore.uploadedFiles.length, 0)
      assert.strictEqual(await fileStorage.hasBlob(mainOnly.id), false)
      assert.strictEqual(await fileStorage.hasBlob(shared.id), true)

      // 3) deleteDocumentItem clears both linkedYear and linkedItemId
      docsStore.addCustomDocumentItem(1, { title: 'Custom Proof', category: 'Other' })
      const customId = docsStore.residenceChecklist[1].find((i) => i.title === 'Custom Proof').id
      const linkedFile = await docsStore.uploadFile(
        makeFile('Linked custom', 'custom.pdf'),
        'year_1',
        {
          linkedYear: 1,
          linkedItemId: customId,
        },
      )
      await docsStore.deleteDocumentItem(1, customId)
      const afterUnlink = docsStore.uploadedFiles.find((f) => f.id === linkedFile.id)
      assert.strictEqual(afterUnlink.linkedYear, null)
      assert.strictEqual(afterUnlink.linkedItemId, null)

      // 4) Re-share linkedFile via duplicateProfile: zero extra blobs, deleting duplicate keeps original blob
      const dupMeta = await profilesStore.duplicateProfile(mainId)
      const keysAfterDup = await fileStorage.getAllBlobKeys()
      assert.strictEqual(keysAfterDup.includes(linkedFile.id), true)
      await profilesStore.deleteProfile(dupMeta.id)
      assert.strictEqual(await fileStorage.hasBlob(linkedFile.id), true)

      // 5) deleteProfile(Spouse) deletes spouseOnly & shared (now unreferenced)
      await profilesStore.deleteProfile(spouseId)
      assert.strictEqual(await fileStorage.hasBlob(spouseOnly.id), false)
      assert.strictEqual(await fileStorage.hasBlob(shared.id), false)

      // 6) Startup orphan sweep reclaims injected unreferenced blob
      const orphanId = await toCanonicalBlobId(enc('orphan blob bytes'))
      await fileStorage.saveBlobIfAbsent({
        id: orphanId,
        mimeType: 'application/pdf',
        size: 17,
        data: enc('orphan blob bytes').buffer,
        uploadedAt: new Date().toISOString(),
      })
      const sweep = await vaultService.gcUnreferencedBlobs(null)
      assert.strictEqual(sweep.deletedIds.includes(orphanId), true)
      assert.strictEqual(await fileStorage.hasBlob(orphanId), false)

      // 7) GC refuses to delete when bno_vault_migrated_v1 !== true (even for canonical unreferenced blobs)
      await dbService.setItem(VAULT_MIGRATED_KEY, false)
      await fileStorage.saveFile({
        id: 'file_legacy_guard',
        mimeType: 'application/pdf',
        size: 5,
        data: enc('guard').buffer,
        uploadedAt: new Date().toISOString(),
      })
      const unmigratedCanonId = await toCanonicalBlobId(enc('canonical unmigrated orphan'))
      await fileStorage.saveBlobIfAbsent({
        id: unmigratedCanonId,
        mimeType: 'application/pdf',
        size: 27,
        data: enc('canonical unmigrated orphan').buffer,
        uploadedAt: new Date().toISOString(),
      })
      const guarded = await vaultService.gcUnreferencedBlobs([
        'file_legacy_guard',
        unmigratedCanonId,
      ])
      assert.strictEqual(guarded.deletedIds.length, 0)
      assert.strictEqual(await fileStorage.hasBlob('file_legacy_guard'), true)
      assert.strictEqual(await fileStorage.hasBlob(unmigratedCanonId), true)
    })
  })

  // ── 7. Two-Way ZIP Export/Import, Partial Export & Rollback Safety ─────────
  describe('7. Two-Way ZIP Export/Import, Missing-Blob Partial Export & Rollback Safety', () => {
    it('exports only active profile files, skips missing blobs cleanly, imports legacy ZIPs, rejects corrupt ZIPs, and preserves vault on YAML import', async () => {
      const profilesStore = useProfilesStore()
      const absentsStore = useAbsentsStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await absentsStore.initStore()
      await docsStore.initStore()

      const mainId = profilesStore.activeProfileId
      const spouseMeta = await profilesStore.createProfile('Spouse', '#E91E63')
      const spouseOnly = await docsStore.uploadFile(
        makeFile('Spouse exclusive', 'spouse_only.pdf'),
        'other',
      )

      await profilesStore.switchProfile(mainId)
      const addr = docsStore.addAddress({
        addressLine1: '1 Baker St',
        city: 'London',
        postcode: 'NW1 6XE',
        startDate: '2022-01-01',
        isCurrent: true,
      })
      const intact = await docsStore.uploadFile(
        makeFile('Intact file', 'intact.pdf'),
        'addresses',
        {
          linkedAddressId: addr.id,
        },
      )
      await docsStore.uploadFile(makeFile('PNG image data', 'photo.png', 'image/png'), 'other')
      await docsStore.uploadFile(makeFile('Plain text notes', 'notes.txt', 'text/plain'), 'other')
      const missing = await docsStore.uploadFile(makeFile('Will vanish', 'missing.pdf'), 'other')
      await fileStorage.deleteFile(missing.id)

      // Partial export skips missing blob & omits vaultFiles from backup.yaml
      const exported = await exportZipBackup(absentsStore, docsStore, 'Main Applicant')
      assert.strictEqual(exported.fileCount, 3)
      assert.strictEqual(exported.missingFiles.length, 1)
      assert.strictEqual(exported.missingFiles[0].name, 'missing.pdf')

      const zipBytes = new Uint8Array(await exported.blob.arrayBuffer())
      const readZipCompressionMethods = (bytes) => {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const decoder = new TextDecoder()
        const methods = {}
        let offset = 0
        while (offset + 30 <= bytes.length) {
          const sig = view.getUint32(offset, true)
          if (sig !== 0x04034b50) break
          const method = view.getUint16(offset + 8, true)
          const compressedSize = view.getUint32(offset + 18, true)
          const nameLen = view.getUint16(offset + 26, true)
          const extraLen = view.getUint16(offset + 28, true)
          const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLen))
          methods[name] = method
          offset += 30 + nameLen + extraLen + compressedSize
        }
        return methods
      }
      const compressionMethods = readZipCompressionMethods(zipBytes)
      // 0 = STORE for PDF/image, 8 = DEFLATE for YAML/TXT
      assert.strictEqual(compressionMethods['files/addresses/intact.pdf'], 0)
      assert.strictEqual(compressionMethods['files/other/photo.png'], 0)
      assert.strictEqual(compressionMethods['files/other/notes.txt'], 8)
      assert.strictEqual(compressionMethods['files-manifest.yaml'], 8)
      assert.strictEqual(compressionMethods['backup.yaml'], 8)

      const zipObj = await JSZip.loadAsync(zipBytes)
      const backupYamlText = await zipObj.file('backup.yaml').async('string')
      assert.strictEqual(backupYamlText.includes('vaultFiles'), false)
      const manifestYamlText = await zipObj.file('files-manifest.yaml').async('string')
      assert.strictEqual(manifestYamlText.includes(`linkedAddressId: ${addr.id}`), true)

      // Old-format ZIP with legacy file_... IDs, no linkedAddressId, duplicate bytes, and custom checklist item
      const legacyZip = new JSZip()
      const sharedDupBytes = enc('legacy duplicate content').buffer
      legacyZip.file(
        'backup.yaml',
        stringify({
          version: 1,
          visa_start_date: '2022-01-01',
          documents: {
            residenceChecklist: {
              1: [
                {
                  id: 'custom_legacy_1',
                  title: 'Legacy Custom',
                  isCustom: true,
                  status: 'collected',
                },
              ],
            },
            addressHistory: [
              {
                id: 'addr_new',
                addressLine1: 'New Road',
                startDate: '2022-02-01',
                isCurrent: true,
              },
            ],
          },
        }),
      )
      legacyZip.file(
        'files-manifest.yaml',
        stringify([
          {
            id: 'file_old_1',
            name: 'dup1.pdf',
            folderId: 'year_1',
            mimeType: 'application/pdf',
            size: sharedDupBytes.byteLength,
            linkedYear: 1,
            linkedItemId: 'custom_legacy_1',
            zipPath: 'year_1/dup1.pdf',
          },
          {
            id: 'file_old_2',
            name: 'dup2.pdf',
            folderId: 'year_1',
            mimeType: 'application/pdf',
            size: sharedDupBytes.byteLength,
            zipPath: 'year_1/dup2.pdf',
          },
        ]),
      )
      legacyZip.file('files/year_1/dup1.pdf', sharedDupBytes)
      legacyZip.file('files/year_1/dup2.pdf', sharedDupBytes)

      const importRes = await importZipBackup(
        await legacyZip.generateAsync({ type: 'arraybuffer' }),
        absentsStore,
        docsStore,
      )
      assert.strictEqual(importRes.filesImported, 1)
      assert.strictEqual(importRes.skippedDuplicates, 1)
      assert.strictEqual(isCanonicalBlobId(docsStore.uploadedFiles[0].id), true)
      assert.strictEqual(docsStore.uploadedFiles[0].linkedItemId, 'custom_legacy_1')
      // Prior intact blob GC'd while Spouse's blob remains untouched
      assert.strictEqual(await fileStorage.hasBlob(intact.id), false)
      assert.strictEqual(await fileStorage.hasBlob(spouseOnly.id), true)

      // Path traversal ZIP throws and leaves vault untouched
      const evilZip = new JSZip()
      evilZip.file(
        'files-manifest.yaml',
        stringify([{ id: 'x', name: 'evil.pdf', folderId: 'other', zipPath: '../evil.pdf' }]),
      )
      evilZip.file('files/evil.pdf', enc('evil'))
      const beforeEvilCount = docsStore.uploadedFiles.length
      await assert.rejects(
        () =>
          importZipBackup(
            evilZip.generateAsync({ type: 'arraybuffer' }).then((b) => b),
            absentsStore,
            docsStore,
          ),
        /Unsafe/,
      )
      assert.strictEqual(docsStore.uploadedFiles.length, beforeEvilCount)

      // Standalone .yaml import stays synchronous, keeps vaultFiles, prunes orphaned links
      const addrFile = await docsStore.uploadFile(makeFile('Addr doc', 'addr.pdf'), 'addresses', {
        linkedAddressId: 'addr_new',
      })
      const yamlImportRes = importBackup(
        stringify({
          version: 1,
          documents: {
            addressHistory: [
              {
                id: 'addr_replaced',
                addressLine1: 'Other St',
                startDate: '2023-01-01',
                isCurrent: true,
              },
            ],
          },
        }),
        absentsStore,
        docsStore,
      )
      assert.strictEqual(yamlImportRes.docsImported, true)
      assert.strictEqual(docsStore.uploadedFiles.length, 2)
      const keptAddrFile = docsStore.uploadedFiles.find((f) => f.id === addrFile.id)
      assert.strictEqual(keptAddrFile.linkedAddressId, null)

      // refreshProfilesData reloads cached metadata & profilesData
      const rawProfilesData = await dbService.getItem(profileService.PROFILES_DATA_KEY)
      rawProfilesData[spouseMeta.id].visaStartDate = '2024-07-01'
      await dbService.setItem(profileService.PROFILES_DATA_KEY, rawProfilesData)
      await profilesStore.refreshProfilesData()
      assert.strictEqual(profilesStore.profilesData[spouseMeta.id].visaStartDate, '2024-07-01')
    })
  })

  // ── 8. Quota Error Detection & Propagation ─────────────────────────────────
  describe('8. dbService.isQuotaExceededError & Quota Propagation', () => {
    it('detects standard and Firefox quota error shapes', () => {
      assert.strictEqual(dbService.isQuotaExceededError({ name: 'QuotaExceededError' }), true)
      assert.strictEqual(
        dbService.isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }),
        true,
      )
      assert.strictEqual(dbService.isQuotaExceededError({ code: 22 }), true)
      assert.strictEqual(dbService.isQuotaExceededError({ code: 1014 }), true)
      assert.strictEqual(dbService.isQuotaExceededError({ name: 'AbortError', code: 20 }), false)
      assert.strictEqual(dbService.isQuotaExceededError(null), false)
    })

    it('rethrows QuotaExceededError on IndexedDB write failures instead of falling back to memoryFallback', async () => {
      const db = await dbService.getDB()
      const origTransaction = db.transaction.bind(db)
      const makeQuotaErr = () => new DOMException('Storage quota exceeded', 'QuotaExceededError')

      db.transaction = () => {
        const tx = {
          error: null,
          onabort: null,
          onerror: null,
          oncomplete: null,
          objectStore: () => ({
            getKey: () => {
              const req = {}
              queueMicrotask(() => {
                req.result = undefined
                req.onsuccess?.()
              })
              return req
            },
            put: () => {
              const req = {}
              queueMicrotask(() => {
                const qErr = makeQuotaErr()
                req.error = qErr
                tx.error = qErr
                if (req.onerror) {
                  req.onerror()
                } else {
                  tx.onerror?.()
                }
              })
              return req
            },
          }),
        }
        return tx
      }

      try {
        await assert.rejects(
          () => dbService.setItem('quota_test_key', { ok: false }),
          (err) => dbService.isQuotaExceededError(err),
        )
        await assert.rejects(
          () => dbService.setItems({ quota_test_a: 1, quota_test_b: 2 }),
          (err) => dbService.isQuotaExceededError(err),
        )
        await assert.rejects(
          () =>
            fileStorage.saveBlobIfAbsent({
              id: 'sha256_' + 'f'.repeat(64),
              mimeType: 'application/pdf',
              size: 4,
              data: enc('test').buffer,
              uploadedAt: new Date().toISOString(),
            }),
          (err) =>
            err.code === VAULT_ERROR_CODES.QUOTA_EXCEEDED && err.name === 'QuotaExceededError',
        )
      } finally {
        db.transaction = origTransaction
      }

      // Ensure failed writes did not populate memoryFallback
      assert.strictEqual(await dbService.getItem('quota_test_key'), null)
    })

    it('rolls back uploadedFiles and checklist promotion on QuotaExceededError during uploadFile', async () => {
      const profilesStore = useProfilesStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await docsStore.initStore()

      const councilTaxItem = docsStore.residenceChecklist[1].find(
        (i) => i.id === 'year_1_council_tax',
      )
      assert.strictEqual(councilTaxItem.status, 'pending')

      const db = await dbService.getDB()
      const origTransaction = db.transaction.bind(db)
      const makeQuotaErr = () => new DOMException('Storage quota exceeded', 'QuotaExceededError')

      // Allow binary `files` store writes, fail `app_state` writes with QuotaExceededError
      db.transaction = (storeNames, mode) => {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames]
        if (names.length === 1 && names[0] === dbService.STORE_NAME && mode === 'readwrite') {
          const tx = {
            error: null,
            onabort: null,
            onerror: null,
            oncomplete: null,
            objectStore: () => ({
              put: () => {
                const req = {}
                queueMicrotask(() => {
                  const qErr = makeQuotaErr()
                  req.error = qErr
                  tx.error = qErr
                  if (req.onerror) req.onerror()
                  else tx.onerror?.()
                })
                return req
              },
            }),
          }
          return tx
        }
        return origTransaction(storeNames, mode)
      }

      try {
        await assert.rejects(
          () =>
            docsStore.uploadFile(makeFile('Quota fail doc', 'quota_fail.pdf'), 'year_1', {
              linkedYear: 1,
              linkedItemId: 'year_1_council_tax',
            }),
          (err) => err.code === VAULT_ERROR_CODES.QUOTA_EXCEEDED,
        )
      } finally {
        db.transaction = origTransaction
      }

      assert.strictEqual(docsStore.uploadedFiles.length, 0)
      const afterItem = docsStore.residenceChecklist[1].find((i) => i.id === 'year_1_council_tax')
      assert.strictEqual(afterItem.status, 'pending')
    })
  })

  // ── 9. MR !15 Security, Integrity & Concurrency Regressions ────────────────
  describe('9. MR !15 Security, Integrity & Concurrency Regressions', () => {
    it('rejects empty/unrelated ZIP without wiping active vault or GCing blobs', async () => {
      const profilesStore = useProfilesStore()
      const absentsStore = useAbsentsStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await absentsStore.initStore()
      await docsStore.initStore()

      const kept = await docsStore.uploadFile(makeFile('Important bill', 'keep.pdf'), 'year_1')
      const emptyZip = new JSZip()
      emptyZip.file('README.txt', 'not a backup')

      await assert.rejects(
        () =>
          importZipBackup(
            emptyZip.generateAsync({ type: 'arraybuffer' }).then((b) => b),
            absentsStore,
            docsStore,
          ),
        /Invalid ZIP archive/,
      )
      assert.strictEqual(docsStore.uploadedFiles.length, 1)
      assert.strictEqual(await fileStorage.hasBlob(kept.id), true)
    })

    it('supports legacy manifests without zipPath, root-level files/<filename>, and report..final.pdf round-trip', async () => {
      const profilesStore = useProfilesStore()
      const absentsStore = useAbsentsStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await absentsStore.initStore()
      await docsStore.initStore()

      // Legacy manifest omitting zipPath
      const noZipPathZip = new JSZip()
      noZipPathZip.file(
        'files-manifest.yaml',
        stringify([
          {
            id: 'file_legacy_no_zippath',
            name: 'legacy.pdf',
            folderId: 'year_2',
            mimeType: 'application/pdf',
          },
        ]),
      )
      noZipPathZip.file('files/year_2/legacy.pdf', enc('legacy without zipPath'))
      const res1 = await importZipBackup(
        await noZipPathZip.generateAsync({ type: 'arraybuffer' }),
        absentsStore,
        docsStore,
      )
      assert.strictEqual(res1.filesImported, 1)
      assert.strictEqual(docsStore.uploadedFiles[0].name, 'legacy.pdf')

      // Manifest-less root-level files/root.pdf
      const rootFileZip = new JSZip()
      rootFileZip.file('files/root.pdf', enc('root level file'))
      const res2 = await importZipBackup(
        await rootFileZip.generateAsync({ type: 'arraybuffer' }),
        absentsStore,
        docsStore,
      )
      assert.strictEqual(res2.filesImported, 1)
      assert.strictEqual(docsStore.uploadedFiles[0].name, 'root.pdf')
      assert.strictEqual(docsStore.uploadedFiles[0].folderId, 'other')

      // Multi-dot filename report..final.pdf uploads, exports, and re-imports cleanly
      await docsStore.resetAll()
      await docsStore.uploadFile(makeFile('multi dot content', 'report..final.pdf'), 'other')
      const exported = await exportZipBackup(absentsStore, docsStore, 'Main Applicant')
      await docsStore.resetAll()
      const res3 = await importZipBackup(await exported.blob.arrayBuffer(), absentsStore, docsStore)
      assert.strictEqual(res3.filesImported, 1)
      assert.strictEqual(docsStore.uploadedFiles[0].name, 'report..final.pdf')

      // Unsafe filenames rejected on upload and rename
      await assert.rejects(
        () => docsStore.uploadFile(makeFile('bad', '../escape.pdf'), 'other'),
        (err) => err.code === VAULT_ERROR_CODES.INVALID_FILENAME,
      )
      await assert.rejects(
        () => docsStore.renameFile(docsStore.uploadedFiles[0].id, 'a/b.pdf'),
        (err) => err.code === VAULT_ERROR_CODES.INVALID_FILENAME,
      )
    })

    it('enforces MAX_FILE_SIZE in fileStorageService and bounded streaming in importZipBackup', async () => {
      const oversize = new Uint8Array(fileStorage.MAX_FILE_SIZE + 1)
      await assert.rejects(
        () =>
          fileStorage.saveFile({
            id: 'sha256_' + 'a'.repeat(64),
            mimeType: 'application/pdf',
            size: oversize.byteLength,
            data: oversize.buffer,
            uploadedAt: new Date().toISOString(),
          }),
        (err) => err.code === VAULT_ERROR_CODES.FILE_TOO_LARGE,
      )
      await assert.rejects(
        () =>
          fileStorage.saveBlobIfAbsent({
            id: 'sha256_' + 'b'.repeat(64),
            mimeType: 'application/pdf',
            size: oversize.byteLength,
            data: oversize.buffer,
            uploadedAt: new Date().toISOString(),
          }),
        (err) => err.code === VAULT_ERROR_CODES.FILE_TOO_LARGE,
      )
      // Raw Blob input without declared blobRecord.size must also be rejected
      const oversizeBlob = new Blob([oversize], { type: 'application/pdf' })
      await assert.rejects(
        () =>
          fileStorage.saveFile({
            id: 'sha256_' + 'c'.repeat(64),
            mimeType: 'application/pdf',
            data: oversizeBlob,
            uploadedAt: new Date().toISOString(),
          }),
        (err) => err.code === VAULT_ERROR_CODES.FILE_TOO_LARGE,
      )
      await assert.rejects(
        () =>
          fileStorage.saveBlobIfAbsent({
            id: 'sha256_' + 'd'.repeat(64),
            mimeType: 'application/pdf',
            data: oversizeBlob,
            uploadedAt: new Date().toISOString(),
          }),
        (err) => err.code === VAULT_ERROR_CODES.FILE_TOO_LARGE,
      )

      const profilesStore = useProfilesStore()
      const absentsStore = useAbsentsStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await absentsStore.initStore()
      await docsStore.initStore()

      const bombZip = new JSZip()
      bombZip.file('files/other/huge.pdf', oversize)
      await assert.rejects(
        () =>
          importZipBackup(
            bombZip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }).then((b) => b),
            absentsStore,
            docsStore,
          ),
        /exceeds maximum size/,
      )
      assert.strictEqual(docsStore.uploadedFiles.length, 0)
    })

    it('rolls back documentsStore and newly written blobs when absentsStore.importYAML throws', async () => {
      const profilesStore = useProfilesStore()
      const absentsStore = useAbsentsStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await absentsStore.initStore()
      await docsStore.initStore()

      const original = await docsStore.uploadFile(makeFile('Original file', 'orig.pdf'), 'year_1')
      const incomingBytes = enc('Incoming ZIP file bytes')
      const incomingId = await toCanonicalBlobId(incomingBytes)

      const zip = new JSZip()
      zip.file('backup.yaml', stringify({ version: 1, visa_start_date: '2022-01-01' }))
      zip.file(
        'files-manifest.yaml',
        stringify([
          {
            id: incomingId,
            name: 'incoming.pdf',
            folderId: 'year_2',
            mimeType: 'application/pdf',
            zipPath: 'year_2/incoming.pdf',
          },
        ]),
      )
      zip.file('files/year_2/incoming.pdf', incomingBytes)

      const failingAbsents = {
        importYAML() {
          throw new Error('simulated importYAML failure')
        },
      }

      await assert.rejects(
        () =>
          importZipBackup(
            zip.generateAsync({ type: 'arraybuffer' }).then((b) => b),
            failingAbsents,
            docsStore,
          ),
        /simulated importYAML failure/,
      )

      assert.strictEqual(docsStore.uploadedFiles.length, 1)
      assert.strictEqual(docsStore.uploadedFiles[0].id, original.id)
      assert.strictEqual(await fileStorage.hasBlob(original.id), true)
      assert.strictEqual(await fileStorage.hasBlob(incomingId), false)
    })

    it('canonicalizes bare standard checklist item IDs in sanitizeVaultLinksForProfile', () => {
      const sanitized = sanitizeVaultLinksForProfile(
        [
          {
            id: 'sha256_' + '1'.repeat(64),
            name: 'ct.pdf',
            folderId: 'year_1',
            linkedYear: 1,
            linkedItemId: 'council_tax',
          },
        ],
        {},
      )
      assert.strictEqual(sanitized[0].linkedItemId, 'year_1_council_tax')
    })

    it('aborts transaction when awaitWriteTransaction setup throws and resets dbPromise on open error', async () => {
      let aborted = false
      const fakeTx = {
        error: null,
        onabort: null,
        onerror: null,
        oncomplete: null,
        abort() {
          aborted = true
        },
      }
      await assert.rejects(
        () =>
          dbService.awaitWriteTransaction(fakeTx, {
            setup: () => {
              throw new Error('setup boom')
            },
          }),
        /setup boom/,
      )
      assert.strictEqual(aborted, true)

      // getDB() clears rejected dbPromise so a subsequent open can succeed
      const origOpen = window.indexedDB.open.bind(window.indexedDB)
      let calls = 0
      dbService.resetDBCache()
      window.indexedDB.open = (...args) => {
        calls++
        if (calls === 1) {
          const fakeReq = { error: new Error('transient open error') }
          queueMicrotask(() => fakeReq.onerror?.({ target: fakeReq }))
          return fakeReq
        }
        return origOpen(...args)
      }
      try {
        await assert.rejects(() => dbService.getDB(), /transient open error/)
        const db = await dbService.getDB()
        assert.ok(db)
      } finally {
        window.indexedDB.open = origOpen
      }
    })

    it('serializes concurrent shareDocumentToProfiles + syncUpdatedAbsenceAcrossProfiles without dropping shared doc refs', async () => {
      const profilesStore = useProfilesStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await docsStore.initStore()

      const mainId = profilesStore.activeProfileId
      const spouseMeta = await profilesStore.createProfile('Spouse', '#E91E63')
      await profilesStore.switchProfile(mainId)

      const sharedDoc = await docsStore.uploadFile(makeFile('Household doc', 'hh.pdf'), 'year_1')
      const absRecord = {
        id: 'trip_race_1',
        startDate: '2024-01-01',
        endDate: '2024-01-05',
        dest: 'Paris',
      }

      await Promise.all([
        profileService.shareDocumentToProfiles(sharedDoc, [spouseMeta.id]),
        profileService.syncUpdatedAbsenceAcrossProfiles(absRecord),
      ])

      const profilesData = await profileService.getProfilesData()
      const spouseDocs = profilesData[spouseMeta.id]?.documents?.vaultFiles || []
      assert.strictEqual(
        spouseDocs.some((f) => f.id === sharedDoc.id),
        true,
      )
    })

    it('cancels in-flight upload on profile switch and prevents concurrent duplicate inserts', async () => {
      const profilesStore = useProfilesStore()
      const docsStore = useDocumentsStore()
      await profilesStore.initStore()
      await docsStore.initStore()

      const mainId = profilesStore.activeProfileId
      await profilesStore.createProfile('Spouse', '#E91E63')
      await profilesStore.switchProfile(mainId)

      // Concurrent duplicate uploads of the same file
      const bytes = enc('Concurrent identical bytes')
      const results = await Promise.allSettled([
        docsStore.uploadFile(makeFile(bytes, 'dup_a.pdf'), 'year_1'),
        docsStore.uploadFile(makeFile(bytes, 'dup_b.pdf'), 'year_1'),
      ])
      const fulfilled = results.filter((r) => r.status === 'fulfilled')
      const rejected = results.filter((r) => r.status === 'rejected')
      assert.strictEqual(fulfilled.length, 1)
      assert.strictEqual(rejected.length, 1)
      assert.strictEqual(docsStore.uploadedFiles.length, 1)

      // Mid-upload profile switch cancels upload without leaking into Spouse
      const slowFile = {
        name: 'slow.pdf',
        size: 16,
        type: 'application/pdf',
        arrayBuffer: async () => {
          await new Promise((r) => setTimeout(r, 25))
          return enc('Slow switch bytes').buffer
        },
      }
      const uploadPromise = docsStore.uploadFile(slowFile, 'other')
      docsStore.prepareReload()
      await assert.rejects(() => uploadPromise, /Active profile changed|Profile switch/)
      await docsStore.initStore()
      assert.strictEqual(
        docsStore.uploadedFiles.some((f) => f.name === 'slow.pdf'),
        false,
      )

      // Profile switch during Stage 1 (before JSZip.loadAsync resolves) cancels ZIP import
      const absentsStore = useAbsentsStore()
      const switchZip = new JSZip()
      switchZip.file('backup.yaml', stringify({ version: 1, visa_start_date: '2022-01-01' }))
      const switchZipBytes = await switchZip.generateAsync({ type: 'arraybuffer' })
      const importPromise = importZipBackup(switchZipBytes, absentsStore, docsStore)
      docsStore.prepareReload()
      await assert.rejects(() => importPromise, /Active profile changed/)
      await docsStore.initStore()
    })

    it('migrates Blob row.data and skips duplicate writes under concurrent migration race', async () => {
      const blobData = new Blob([enc('Legacy blob payload')], { type: 'application/pdf' })
      await fileStorage.saveFile({
        id: 'file_legacy_blob_obj',
        name: 'blob_legacy.pdf',
        folderId: 'year_1',
        mimeType: 'application/pdf',
        size: blobData.size,
        data: blobData,
        uploadedAt: '2024-01-01T00:00:00.000Z',
      })

      // Fire two migrations concurrently on an unmigrated DB so the second hits the in-tx sentinel re-check
      const [r1, r2] = await Promise.all([
        vaultService.migrateVaultToPerProfile(),
        vaultService.migrateVaultToPerProfile(),
      ])
      const migratedCount = [r1, r2].filter((r) => r.migrated === true).length
      const skippedCount = [r1, r2].filter((r) => r.migrated === false).length
      assert.strictEqual(migratedCount, 1)
      assert.strictEqual(skippedCount, 1)
      const winner = r1.migrated ? r1 : r2
      assert.strictEqual(winner.rekeyedCount, 1)

      const docs = await dbService.getItem(DOCUMENTS_STORAGE_KEY)
      assert.strictEqual(
        (docs?.vaultFiles || []).filter((f) => f.name === 'blob_legacy.pdf').length,
        1,
      )

      // Calling migrate again with sentinel true is a clean no-op
      const third = await vaultService.migrateVaultToPerProfile()
      assert.strictEqual(third.migrated, false)
    })

    it('rethrows non-quota errors from dbService.setItem and dbService.setItems', async () => {
      const db = await dbService.getDB()
      const origTx = db.transaction.bind(db)
      db.transaction = () => {
        const tx = {
          error: null,
          onabort: null,
          onerror: null,
          oncomplete: null,
          objectStore: () => ({
            put: () => {
              const req = {}
              queueMicrotask(() => {
                const err = new Error('disk i/o failure')
                req.error = err
                tx.error = err
                if (req.onerror) req.onerror()
                else tx.onerror?.()
              })
              return req
            },
          }),
        }
        return tx
      }
      try {
        await assert.rejects(() => dbService.setItem('non_quota', 123), /disk i\/o failure/)
        await assert.rejects(() => dbService.setItems({ a: 1 }), /disk i\/o failure/)
      } finally {
        db.transaction = origTx
      }
    })
  })
})
