import 'fake-indexeddb/auto'
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { stringify } from 'yaml'
import { createPinia, setActivePinia } from 'pinia'

import {
  exportFullBackup,
  exportAbsencesBackup,
  parseYAML,
  importBackup,
} from '../src/services/backupService.js'
import * as dbService from '../src/services/dbService.js'
import * as fileStorage from '../src/services/fileStorageService.js'
import * as vaultService from '../src/services/vaultService.js'
import {
  exportZipBackup,
  importZipBackup,
  shareOrDownloadZipBackup,
} from '../src/services/zipService.js'
import { toCanonicalBlobId } from '../src/utils/hash.js'
import {
  ACTIVE_PROFILE_KEY,
  PROFILES_META_KEY,
  PROFILES_DATA_KEY,
  DOCUMENTS_STORAGE_KEY,
  VAULT_MIGRATED_KEY,
} from '../src/constants/storageKeys.js'
import { useAbsentsStore } from '../src/stores/absents.js'
import { useDocumentsStore } from '../src/stores/documents.js'
import { useProfilesStore } from '../src/stores/profiles.js'
import { enc, makeFile, ensureLocalStorage } from './helpers/fixtures.js'

beforeEach(async () => {
  ensureLocalStorage()
  globalThis.localStorage.clear()
  if (typeof globalThis.window === 'undefined') {
    globalThis.window = { indexedDB: globalThis.indexedDB }
  }
  await dbService.clear()
  setActivePinia(createPinia())
})

// ── backupService.js ──────────────────────────────────────────────────────────
describe('backupService edge cases', () => {
  it('resolveProfileName supports store, meta object, absentsStore fallback, and omits when empty', () => {
    const absentsMock = {
      visaStartDate: '2021-06-01',
      visaExpiryDate: '2026-06-01',
      ukArrivalDate: '2021-06-15',
      ilrApprovedDate: '2026-05-10',
      profileName: 'From Absents',
      absences: [
        // Auto-arrival excluded by ID even without isAutoArrival flag
        {
          id: 'auto_uk_arrival_record',
          startDate: '2021-05-31',
          endDate: '2021-06-15',
          dest: 'UK Arrival',
        },
        // Missing id and dest fallbacks + multi-stop serialization
        {
          startDate: '2022-07-01',
          endDate: '2022-07-20',
          stops: [
            { date: '2022-07-01', dest: 'HK' },
            { date: '2022-07-10', dest: 'Tokyo' },
            { date: '2022-07-20', dest: '' },
          ],
        },
        // Single stop omitted
        {
          id: 'single_stop_id',
          startDate: '2023-01-01',
          endDate: '2023-01-05',
          dest: 'Paris',
          stops: [{ date: '2023-01-01', dest: 'Paris' }],
        },
      ],
    }

    const docsMock = {
      lifeInUk: {},
      englishTest: {},
      nationalInsurance: {},
      residenceChecklist: {},
      addressHistory: [],
    }
    const fromStore = exportFullBackup(absentsMock, docsMock, {
      activeProfile: { name: 'Alice Store' },
    })
    assert.ok(fromStore.includes('Alice Store'))
    assert.ok(fromStore.includes('profile_name: Alice Store'))
    assert.ok(!fromStore.includes('auto_uk_arrival_record'))
    assert.ok(fromStore.includes('stops:'))
    assert.ok(fromStore.includes('Tokyo'))
    assert.ok(fromStore.includes('ilr_approved_date:'))

    const fromMeta = exportAbsencesBackup(absentsMock, { name: 'Bob Meta' })
    assert.ok(fromMeta.includes('profile_name: Bob Meta'))
    assert.ok(fromMeta.includes('visa_expiry_date: 2026-06-01'))
    assert.ok(fromMeta.includes('ilr_approved_date: 2026-05-10'))
    assert.ok(!fromMeta.includes('auto_uk_arrival_record'))

    const fromAbsentsFallback = exportAbsencesBackup(absentsMock, null)
    assert.ok(fromAbsentsFallback.includes('profile_name: From Absents'))

    const emptyProfile = exportAbsencesBackup({ visaStartDate: '2021-01-01', absences: null }, '')
    assert.ok(!emptyProfile.includes('profile_name:'))
  })

  it('parseYAML handles syntax errors, scalars, comments-only, non-strings, and non-strict mode', () => {
    assert.throws(() => parseYAML('invalid: [unclosed'), /Failed to parse YAML file/)
    assert.throws(() => parseYAML('# comment only\n   '), /empty or invalid/)
    assert.throws(() => parseYAML('just a string'), /empty or invalid/)
    assert.throws(() => parseYAML('42'), /empty or invalid/)
    assert.throws(() => parseYAML(''), /non-empty string/)
    assert.throws(() => parseYAML(undefined), /non-empty string/)
    assert.throws(() => parseYAML(123), /non-empty string/)

    // Non-strict mode returns parsed object without throwing schema errors
    const loose = parseYAML('visa_start_date: not-a-date\ncustom: 123', { strict: false })
    assert.strictEqual(loose.custom, 123)
  })

  it('importBackup propagates parseYAML errors without mutating stores and supports absence-only YAML', async () => {
    const absents = useAbsentsStore()
    const docs = useDocumentsStore()
    await absents.initStore()
    await docs.initStore()
    absents.setVisaStartDate('2021-06-01')

    assert.throws(() => importBackup('bad: [yaml', absents, docs), /Failed to parse YAML/)
    assert.strictEqual(absents.visaStartDate, '2021-06-01')

    const absenceOnly = stringify({
      visa_start_date: '2022-01-01',
      absences: [{ id: 'a1', startDate: '2022-02-01', endDate: '2022-02-10', dest: 'Trip' }],
    })
    const res = importBackup(absenceOnly, absents, docs)
    assert.strictEqual(res.absenceCount, 1)
    assert.strictEqual(res.docsImported, false)
    assert.strictEqual(absents.visaStartDate, '2022-01-01')
  })
})

// ── dbService.js ──────────────────────────────────────────────────────────────
describe('dbService edge cases & memoryFallback', () => {
  it('supports memoryFallback across all CRUD operations when IndexedDB is unavailable', async () => {
    const origIdb = globalThis.window.indexedDB
    dbService.resetDBCache()
    globalThis.window.indexedDB = null
    try {
      assert.strictEqual(dbService.isIndexedDBAvailable(), false)
      assert.strictEqual(await dbService.getDB(), null)
      assert.strictEqual(await dbService.getItem('missing'), null)

      await dbService.setItem('k1', { v: 1 })
      assert.deepStrictEqual(await dbService.getItem('k1'), { v: 1 })

      await dbService.setItems({ k2: 'two', k3: 3 })
      const multi = await dbService.getItems(['k1', 'k2', 'k4'])
      assert.deepStrictEqual(multi, { k1: { v: 1 }, k2: 'two', k4: null })

      const txRes = await dbService.runAppStateTransaction(['k2', 'k3'], (vals) => ({
        writes: { k5: `${vals.k2}-${vals.k3}` },
        result: 'ok',
      }))
      assert.strictEqual(txRes, 'ok')
      assert.strictEqual(await dbService.getItem('k5'), 'two-3')

      await dbService.removeItem('k3')
      assert.strictEqual(await dbService.getItem('k3'), null)

      await dbService.clear()
      assert.strictEqual(await dbService.getItem('k1'), null)
    } finally {
      globalThis.window.indexedDB = origIdb
      dbService.resetDBCache()
    }
  })

  it('handles getItems([]), setItems(null/{}), clear() clearing files store, and non-array keysToRead', async () => {
    assert.deepStrictEqual(await dbService.getItems([]), {})
    await dbService.setItems(null)
    await dbService.setItems({})

    await fileStorage.saveFile({
      id: 'sha256_' + 'a'.repeat(64),
      data: enc('abc').buffer,
      size: 3,
    })
    await dbService.clear()
    assert.strictEqual((await fileStorage.getAllBlobKeys()).length, 0)

    const out = await dbService.runAppStateTransaction(null, () => ({
      writes: { tx_non_array: true },
      result: 42,
    }))
    assert.strictEqual(out, 42)
    assert.strictEqual(await dbService.getItem('tx_non_array'), true)
  })

  it('readTxEntries handles empty list, mapValue throw, onComplete throw, and req.onerror', async () => {
    // Empty list normal
    let doneVal = null
    dbService.readTxEntries(
      [],
      (v) => {
        doneVal = v
      },
      () => {
        throw new Error('unexpected')
      },
    )
    assert.deepStrictEqual(doneVal, {})

    // Empty list onComplete throws -> onError called
    let caughtErr = null
    dbService.readTxEntries(
      [],
      () => {
        throw new Error('empty boom')
      },
      (e) => {
        caughtErr = e
      },
    )
    assert.match(caughtErr.message, /empty boom/)

    // mapValue throw deduplicates subsequent errors
    const fakeReq1 = {}
    const fakeReq2 = {}
    const errors = []
    dbService.readTxEntries(
      [
        {
          key: 'a',
          req: fakeReq1,
          mapValue: () => {
            throw new Error('map boom')
          },
        },
        { key: 'b', req: fakeReq2 },
      ],
      () => {
        throw new Error('should not complete')
      },
      (e) => errors.push(e),
    )
    fakeReq1.onsuccess({ target: { result: 'val1' } })
    fakeReq2.onerror({ target: { error: new Error('second error') } })
    assert.strictEqual(errors.length, 1)
    assert.match(errors[0].message, /map boom/)

    // onComplete throws on final entry
    const reqOk = {}
    let finalErr = null
    dbService.readTxEntries(
      [{ key: 'x', req: reqOk }],
      () => {
        throw new Error('complete boom')
      },
      (e) => {
        finalErr = e
      },
    )
    reqOk.onsuccess({ target: { result: 1 } })
    assert.match(finalErr.message, /complete boom/)
  })

  it('awaitWriteTransaction handles tx.onabort, rejected async setup, and double-settlement', async () => {
    let aborted = 0
    const abortTx = {
      error: null,
      onabort: null,
      onerror: null,
      oncomplete: null,
      abort() {
        aborted++
      },
    }
    const pAbort = dbService.awaitWriteTransaction(abortTx, { abortMessage: 'custom abort msg' })
    abortTx.onabort()
    await assert.rejects(() => pAbort, /custom abort msg/)

    const asyncFailTx = {
      error: null,
      onabort: null,
      onerror: null,
      oncomplete: null,
      abort() {
        aborted++
      },
    }
    await assert.rejects(
      () =>
        dbService.awaitWriteTransaction(asyncFailTx, {
          setup: async () => {
            throw new Error('async setup fail')
          },
        }),
      /async setup fail/,
    )
    assert.strictEqual(aborted, 1)
  })

  it('runAppStateTransaction aborts and leaves prior state untouched when updater throws', async () => {
    await dbService.setItem('atomic_key', 'before')
    await assert.rejects(
      () =>
        dbService.runAppStateTransaction(['atomic_key'], () => {
          throw new Error('updater exploded')
        }),
      /updater exploded/,
    )
    assert.strictEqual(await dbService.getItem('atomic_key'), 'before')
  })

  it('migrateFromLocalStorage preserves existing IDB keys, handles missing keys, and catches errors', async () => {
    await dbService.setItem('keep_idb', 'idb_value')
    globalThis.localStorage.setItem('keep_idb', JSON.stringify('ls_stale_value'))
    globalThis.localStorage.setItem('migrate_me', JSON.stringify('fresh_from_ls'))

    await dbService.migrateFromLocalStorage(['keep_idb', 'migrate_me', 'not_in_ls'])
    assert.strictEqual(await dbService.getItem('keep_idb'), 'idb_value')
    assert.strictEqual(globalThis.localStorage.getItem('keep_idb'), null)
    assert.strictEqual(await dbService.getItem('migrate_me'), 'fresh_from_ls')
    assert.strictEqual(globalThis.localStorage.getItem('migrate_me'), null)

    const origLs = globalThis.localStorage
    globalThis.localStorage = {
      getItem() {
        throw new Error('SecurityError')
      },
      removeItem() {},
    }
    try {
      await dbService.migrateFromLocalStorage(['any_key'])
    } finally {
      globalThis.localStorage = origLs
    }
  })

  it('getDB upgrades v1 DB to v2 preserving app_state and creating files store with folderId index', async () => {
    dbService.resetDBCache()
    await new Promise((resolve) => {
      const del = globalThis.window.indexedDB.deleteDatabase('bno_5plus1_tracker_db')
      del.onsuccess = () => resolve()
      del.onerror = () => resolve()
      del.onblocked = () => resolve()
    })
    // Manually create a v1 database with app_state only
    await new Promise((resolve, reject) => {
      const req = globalThis.window.indexedDB.open('bno_5plus1_tracker_db', 1)
      req.onupgradeneeded = (e) => {
        const db = e.target.result
        if (!db.objectStoreNames.contains('app_state')) {
          db.createObjectStore('app_state', { keyPath: 'key' })
        }
      }
      req.onsuccess = (e) => {
        const db = e.target.result
        const tx = db.transaction('app_state', 'readwrite')
        tx.objectStore('app_state').put({ key: 'v1_key', value: 'preserved' })
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
      }
      req.onerror = () => reject(req.error)
    })

    const db = await dbService.getDB()
    assert.strictEqual(db.version, 2)
    assert.ok(db.objectStoreNames.contains('files'))
    const tx = db.transaction('files', 'readonly')
    assert.ok(tx.objectStore('files').indexNames.contains('folderId'))
    assert.strictEqual(await dbService.getItem('v1_key'), 'preserved')
  })
})

// ── fileStorageService.js ─────────────────────────────────────────────────────
describe('fileStorageService edge cases', () => {
  it('supports getAllFilesWithData, createFileURL, formatFileSize, and exact 10 MB boundary', async () => {
    const id = 'sha256_' + 'b'.repeat(64)
    const bytes = enc('hello file')
    await fileStorage.saveFile({
      id,
      name: 'hello.txt',
      folderId: 'other',
      mimeType: 'text/plain',
      size: bytes.byteLength,
      data: bytes.buffer,
    })

    const all = await fileStorage.getAllFilesWithData()
    assert.strictEqual(all.length, 1)
    assert.strictEqual(all[0].id, id)

    const url = fileStorage.createFileURL(all[0])
    assert.ok(typeof url === 'string' && url.startsWith('blob:'))
    URL.revokeObjectURL(url)

    assert.strictEqual(fileStorage.formatFileSize(0), '0 B')
    assert.strictEqual(fileStorage.formatFileSize(null), '0 B')
    assert.strictEqual(fileStorage.formatFileSize(-5), '0 B')
    assert.strictEqual(fileStorage.formatFileSize(Number.NaN), '0 B')
    assert.strictEqual(fileStorage.formatFileSize(Number.POSITIVE_INFINITY), '0 B')
    assert.strictEqual(fileStorage.formatFileSize(0.5), '1 B')
    assert.strictEqual(fileStorage.formatFileSize(512), '512 B')
    assert.strictEqual(fileStorage.formatFileSize(1024), '1.0 KB')
    assert.strictEqual(fileStorage.formatFileSize(1024 * 1024 * 2.5), '2.5 MB')
    assert.strictEqual(fileStorage.formatFileSize(1024 ** 3), '1.0 GB')
    assert.strictEqual(fileStorage.formatFileSize(1024 ** 4), '1024.0 GB')

    // Exact 10 MB boundary succeeds
    const exact10MB = new Uint8Array(fileStorage.MAX_FILE_SIZE)
    await fileStorage.saveFile({
      id: 'sha256_' + 'c'.repeat(64),
      data: exact10MB,
      size: exact10MB.byteLength,
    })
    assert.strictEqual(await fileStorage.hasBlob('sha256_' + 'c'.repeat(64)), true)

    // declaredSize > MAX_FILE_SIZE rejects even with small buffer
    await assert.rejects(
      () =>
        fileStorage.saveFile({
          id: 'sha256_' + 'd'.repeat(64),
          data: enc('tiny').buffer,
          size: fileStorage.MAX_FILE_SIZE + 1,
        }),
      /exceeds maximum/,
    )
  })

  it('handles falsy IDs and FileReader onload/onerror in readFileAsArrayBuffer', async () => {
    assert.strictEqual(await fileStorage.hasBlob(''), false)
    assert.strictEqual(await fileStorage.hasBlob(null), false)
    assert.strictEqual(await fileStorage.getFile(''), null)
    assert.strictEqual(await fileStorage.getFile(undefined), null)
    await fileStorage.deleteFile('')
    await fileStorage.deleteFile(null)

    const origFileReader = globalThis.FileReader
    try {
      globalThis.FileReader = class MockReader {
        readAsArrayBuffer() {
          queueMicrotask(() => {
            this.result = enc('from reader').buffer
            this.onload()
          })
        }
      }
      const ab = await fileStorage.readFileAsArrayBuffer({ name: 'test.bin', size: 11 })
      assert.strictEqual(new TextDecoder().decode(ab), 'from reader')

      globalThis.FileReader = class ErrorReader {
        readAsArrayBuffer() {
          queueMicrotask(() => {
            this.error = new Error('read boom')
            this.onerror()
          })
        }
      }
      await assert.rejects(
        () => fileStorage.readFileAsArrayBuffer({ name: 'fail.bin', size: 4 }),
        /read boom/,
      )
    } finally {
      if (origFileReader) globalThis.FileReader = origFileReader
      else delete globalThis.FileReader
    }
  })

  it('returns empty/false gracefully when IndexedDB is unavailable', async () => {
    const origIdb = globalThis.window.indexedDB
    dbService.resetDBCache()
    globalThis.window.indexedDB = null
    try {
      assert.deepStrictEqual(
        await fileStorage.saveBlobIfAbsent({ id: 'x', data: enc('a').buffer }),
        {
          written: false,
        },
      )
      assert.strictEqual(await fileStorage.hasBlob('x'), false)
      assert.deepStrictEqual(await fileStorage.getAllBlobKeys(), [])
      assert.strictEqual(await fileStorage.getFile('x'), null)
      assert.deepStrictEqual(await fileStorage.getAllFilesWithData(), [])
      await fileStorage.deleteFile('x')
      await fileStorage.clearFiles()
    } finally {
      globalThis.window.indexedDB = origIdb
      dbService.resetDBCache()
    }
  })
})

// ── vaultService.js ───────────────────────────────────────────────────────────
describe('vaultService edge cases', () => {
  it('migrates fresh DB with 0 legacy keys, drops corrupted rows, handles Uint8Array subarray, and merges dedup links', async () => {
    const freshRes = await vaultService.migrateVaultToPerProfile()
    assert.strictEqual(freshRes.migrated, true)
    assert.strictEqual(freshRes.rekeyedCount, 0)
    assert.strictEqual(freshRes.dedupedCount, 0)

    // Reset sentinel for complex migration scenario
    await dbService.clear()
    await dbService.setItem(ACTIVE_PROFILE_KEY, 'p1')
    await dbService.setItem(PROFILES_META_KEY, [
      { id: 'p1', name: 'Main' },
      { id: 'p2', name: 'Spouse' },
    ])
    await dbService.setItem(DOCUMENTS_STORAGE_KEY, {
      addressHistory: [{ id: 'addr_1', addressLine1: '10 Downing St' }],
      vaultFiles: [],
    })
    await dbService.setItem(PROFILES_DATA_KEY, {}) // p2 missing from profilesData

    const backing = enc('XXSHARED_BYTESYY')
    const subarray = backing.subarray(2, 14) // 'SHARED_BYTES'
    const canonId = await toCanonicalBlobId(subarray)

    // Corrupted rows (null data / string data)
    await fileStorage.saveFile({ id: 'file_corrupt_null', name: 'bad1.pdf', data: null })
    await fileStorage.saveFile({ id: 'file_corrupt_str', name: 'bad2.pdf', data: 'not-binary' })

    // Duplicate content where later key has earlier uploadedAt and linkedAddressId
    await fileStorage.saveFile({
      id: 'file_a_later',
      name: 'first.pdf',
      folderId: 'year_1',
      mimeType: 'application/pdf',
      size: subarray.byteLength,
      data: subarray,
      uploadedAt: '2025-05-01T00:00:00.000Z',
    })
    await fileStorage.saveFile({
      id: 'file_b_earlier',
      name: 'second.pdf',
      folderId: 'addresses',
      mimeType: 'application/pdf',
      size: subarray.byteLength,
      data: enc('SHARED_BYTES').buffer,
      uploadedAt: '2024-01-01T00:00:00.000Z',
      linkedAddressId: 'addr_1',
    })

    const res = await vaultService.migrateVaultToPerProfile()
    assert.strictEqual(res.migrated, true)
    assert.strictEqual(res.dedupedCount, 1)

    const docs = await dbService.getItem(DOCUMENTS_STORAGE_KEY)
    const entry = docs.vaultFiles.find((f) => f.id === canonId)
    assert.ok(entry)
    assert.strictEqual(entry.uploadedAt, '2024-01-01T00:00:00.000Z')
    assert.strictEqual(entry.linkedAddressId, 'addr_1')
  })

  it('gcUnreferencedBlobs handles empty list, non-existent IDs, stale activeId in profilesData, and retainedIds', async () => {
    await dbService.setItem(VAULT_MIGRATED_KEY, true)
    const liveBytes = enc('live')
    const staleBytes = enc('stale')
    const orphanBytes = enc('orphan')
    const liveId = await toCanonicalBlobId(liveBytes)
    const staleId = await toCanonicalBlobId(staleBytes)
    const orphanId = await toCanonicalBlobId(orphanBytes)

    await fileStorage.saveFile({ id: liveId, data: liveBytes.buffer, size: liveBytes.byteLength })
    await fileStorage.saveFile({
      id: staleId,
      data: staleBytes.buffer,
      size: staleBytes.byteLength,
    })
    await fileStorage.saveFile({
      id: orphanId,
      data: orphanBytes.buffer,
      size: orphanBytes.byteLength,
    })

    await dbService.setItem(ACTIVE_PROFILE_KEY, 'p1')
    await dbService.setItem(PROFILES_META_KEY, [{ id: 'p1', name: 'Main' }])
    await dbService.setItem(DOCUMENTS_STORAGE_KEY, {
      vaultFiles: [{ id: liveId, name: 'live.pdf' }],
    })
    // Stale copy under activeId AND orphaned profile p_ghost must be ignored
    await dbService.setItem(PROFILES_DATA_KEY, {
      p1: { documents: { vaultFiles: [{ id: staleId, name: 'stale.pdf' }] } },
      p_ghost: { documents: { vaultFiles: [{ id: orphanId, name: 'orphan.pdf' }] } },
    })

    // Empty list no-op
    assert.deepStrictEqual(await vaultService.gcUnreferencedBlobs([]), {
      deletedIds: [],
      retainedIds: [],
    })

    // Explicit non-existent ID must NOT be reported in deletedIds
    const nonExistent = 'sha256_' + 'f'.repeat(64)
    const explicit = await vaultService.gcUnreferencedBlobs([nonExistent, liveId, null, '', liveId])
    assert.deepStrictEqual(explicit.deletedIds, [])
    assert.deepStrictEqual(explicit.retainedIds, [liveId])

    // Default full sweep removes staleId and orphanId, retains liveId
    const sweep = await vaultService.gcUnreferencedBlobs()
    assert.deepStrictEqual(sweep.deletedIds.sort(), [orphanId, staleId].sort())
    assert.deepStrictEqual(sweep.retainedIds, [liveId])
  })
})

// ── zipService.js ─────────────────────────────────────────────────────────────
describe('zipService edge cases', () => {
  it('handles export filename sanitization collisions, folder clamping, and disallowed MIME downgrade', async () => {
    const id1 = await toCanonicalBlobId(enc('doc one'))
    const id2 = await toCanonicalBlobId(enc('doc two'))
    await fileStorage.saveFile({ id: id1, data: enc('doc one').buffer, size: 7 })
    await fileStorage.saveFile({ id: id2, data: enc('doc two').buffer, size: 7 })

    const fakeDocs = {
      uploadedFiles: [
        { id: id1, name: 'a/b.pdf', folderId: 'bogus_folder', mimeType: 'text/html', size: 7 },
        {
          id: id2,
          name: 'a\\b.pdf',
          folderId: 'bogus_folder',
          mimeType: 'application/pdf',
          size: 7,
        },
        { id: '', name: 'skipped.pdf', folderId: 'other', size: 1 },
      ],
      exportData: () => ({}),
    }
    const fakeAbsents = {
      visaStartDate: '2021-01-01',
      absences: [],
    }

    const res = await exportZipBackup(fakeAbsents, fakeDocs, 'Test')
    assert.strictEqual(res.fileCount, 2)
    const zip = await JSZip.loadAsync(await res.blob.arrayBuffer())
    const manifest = await zip.file('files-manifest.yaml').async('string')
    assert.ok(manifest.includes('folderId: other'))
    assert.ok(manifest.includes('application/octet-stream'))
    assert.ok(manifest.includes('a_b (2).pdf'))
  })

  it('handles alternate filenames, invalid Stage 1 YAML, missing file, 0-byte, and duplicate distinct content', async () => {
    const profiles = useProfilesStore()
    const absents = useAbsentsStore()
    const docs = useDocumentsStore()
    await profiles.initStore()
    await absents.initStore()
    await docs.initStore()

    // Corrupt non-ZIP
    await assert.rejects(() => importZipBackup(enc('not a zip'), absents, docs))

    // Invalid backup.yaml fails Stage 1 without writing blobs
    const b1 = enc('never written')
    const id1 = await toCanonicalBlobId(b1)
    const badYamlZip = new JSZip()
    badYamlZip.file('backup.yml', 'visa_start_date: 2021-01-01\nabsences: [{ startDate: bad }]')
    badYamlZip.file(
      'files-manifest.json',
      JSON.stringify([{ id: id1, name: 'x.pdf', folderId: 'other', zipPath: 'other/x.pdf' }]),
    )
    badYamlZip.file('files/other/x.pdf', b1)
    await assert.rejects(() =>
      importZipBackup(
        badYamlZip.generateAsync({ type: 'arraybuffer' }).then((b) => b),
        absents,
        docs,
      ),
    )
    assert.strictEqual(await fileStorage.hasBlob(id1), false)

    // Malformed manifest
    const badManifestZip = new JSZip()
    badManifestZip.file('backup.yaml', stringify({ version: 1, visa_start_date: '2021-01-01' }))
    badManifestZip.file('files-manifest.json', '{not valid json')
    await assert.rejects(
      () =>
        importZipBackup(
          badManifestZip.generateAsync({ type: 'arraybuffer' }).then((b) => b),
          absents,
          docs,
        ),
      /Failed to parse files-manifest/,
    )

    // Missing file referenced by manifest
    const missingZip = new JSZip()
    missingZip.file('backup.yaml', stringify({ version: 1, visa_start_date: '2021-01-01' }))
    missingZip.file(
      'files-manifest.yaml',
      stringify([{ name: 'ghost.pdf', folderId: 'year_1', zipPath: 'year_1/ghost.pdf' }]),
    )
    await assert.rejects(
      () =>
        importZipBackup(
          missingZip.generateAsync({ type: 'arraybuffer' }).then((b) => b),
          absents,
          docs,
        ),
      /missing/i,
    )

    // 0-byte file in ZIP
    const zeroZip = new JSZip()
    zeroZip.file('backup.yaml', stringify({ version: 1, visa_start_date: '2021-01-01' }))
    zeroZip.file('files/other/empty.pdf', new Uint8Array(0))
    await assert.rejects(
      () =>
        importZipBackup(
          zeroZip.generateAsync({ type: 'arraybuffer' }).then((b) => b),
          absents,
          docs,
        ),
      /empty \(0 bytes\)/,
    )

    // Duplicate distinct content with same filename gets auto-suffixed + disallowed MIME downgraded
    const d1 = enc('content alpha')
    const d2 = enc('content beta')
    const dupNameZip = new JSZip()
    dupNameZip.file('backup.yaml', stringify({ version: 1, visa_start_date: '2021-01-01' }))
    dupNameZip.file(
      'files_manifest.yaml',
      stringify([
        { name: 'same.html', folderId: 'other', mimeType: 'text/html', zipPath: 'other/same.html' },
        {
          name: 'same.html',
          folderId: 'other',
          mimeType: 'image/svg+xml',
          zipPath: 'other/same2.html',
        },
      ]),
    )
    dupNameZip.file('files/other/same.html', d1)
    dupNameZip.file('files/other/same2.html', d2)
    const imp = await importZipBackup(
      await dupNameZip.generateAsync({ type: 'arraybuffer' }),
      absents,
      docs,
    )
    assert.strictEqual(imp.filesImported, 2)
    assert.deepStrictEqual(docs.uploadedFiles.map((f) => f.name).sort(), [
      'same (2).html',
      'same.html',
    ])
    assert.ok(docs.uploadedFiles.every((f) => f.mimeType === 'application/octet-stream'))
  })

  it('rolls back newly written blobs on Stage 2 failure while preserving pre-existing blobs', async () => {
    const profiles = useProfilesStore()
    const absents = useAbsentsStore()
    const docs = useDocumentsStore()
    await profiles.initStore()
    await absents.initStore()
    await docs.initStore()

    const preExisting = await docs.uploadFile(makeFile('keep me', 'keep.pdf'), 'year_1')
    const newBytes = enc('temporary new file')
    const newId = await toCanonicalBlobId(newBytes)

    const partialFailZip = new JSZip()
    partialFailZip.file('backup.yaml', stringify({ version: 1, visa_start_date: '2022-01-01' }))
    partialFailZip.file(
      'files-manifest.yaml',
      stringify([
        { name: 'new.pdf', folderId: 'year_1', zipPath: 'year_1/new.pdf' },
        { name: 'missing.pdf', folderId: 'year_1', zipPath: 'year_1/missing.pdf' },
      ]),
    )
    partialFailZip.file('files/year_1/new.pdf', newBytes)

    await assert.rejects(
      () =>
        importZipBackup(
          partialFailZip.generateAsync({ type: 'arraybuffer' }).then((b) => b),
          absents,
          docs,
        ),
      /missing/i,
    )
    assert.strictEqual(await fileStorage.hasBlob(newId), false)
    assert.strictEqual(await fileStorage.hasBlob(preExisting.id), true)
    assert.strictEqual(docs.uploadedFiles.length, 1)
  })

  it('imports legacy manifest-less nested subdir ZIP and ignores directory entries', async () => {
    const profiles = useProfilesStore()
    const absents = useAbsentsStore()
    const docs = useDocumentsStore()
    await profiles.initStore()
    await absents.initStore()
    await docs.initStore()

    const zip = new JSZip()
    zip.file('backup.yaml', stringify({ version: 1, visa_start_date: '2021-01-01' }))
    zip.folder('files/year_2/sub')
    zip.file('files/year_2/sub/bill.pdf', enc('nested bill'))

    const res = await importZipBackup(
      await zip.generateAsync({ type: 'arraybuffer' }),
      absents,
      docs,
    )
    assert.strictEqual(res.filesImported, 1)
    assert.strictEqual(docs.uploadedFiles[0].folderId, 'year_2')
    assert.strictEqual(docs.uploadedFiles[0].name, 'sub_bill.pdf')
  })

  it('shareOrDownloadZipBackup handles revokeObjectURL throwing and undefined FileCtor', async () => {
    const appended = []
    const mockDoc = {
      body: {
        appendChild: (el) => appended.push(el),
        removeChild: () => {},
      },
      createElement: () => ({ style: {}, click() {} }),
    }
    const mockUrl = {
      createObjectURL: () => 'blob:mock-1',
      revokeObjectURL: () => {
        throw new Error('revoke fail')
      },
    }
    const result = await shareOrDownloadZipBackup(new Blob(['zip']), 'backup.zip', {
      navigatorObj: undefined,
      documentObj: mockDoc,
      urlObj: mockUrl,
      FileCtor: undefined,
      setTimeoutFn: (fn) => {
        fn()
        return 123 // numeric handle without unref
      },
      logger: { warn() {} },
    })
    assert.strictEqual(result.method, 'download')
  })
})

describe('dbService additional error & lifecycle paths', () => {
  it('handles circular object in cloneForIDB fallback and db.onversionchange', async () => {
    const circular = { name: 'loop' }
    circular.self = circular
    // Should not throw synchronously; structured clone in fake-indexeddb handles circular refs
    await dbService.setItem('circular_key', circular)
    const got = await dbService.getItem('circular_key')
    assert.strictEqual(got.name, 'loop')

    const db = await dbService.getDB()
    assert.strictEqual(typeof db.onversionchange, 'function')
    db.onversionchange()
    // Next getDB() re-opens cleanly
    const db2 = await dbService.getDB()
    assert.ok(db2)
  })

  it('awaitWriteTransaction tolerates tx.abort() throwing and normalizeError throwing', async () => {
    const tx = {
      error: null,
      onabort: null,
      onerror: null,
      oncomplete: null,
      abort() {
        throw new Error('tx already inactive')
      },
    }
    await assert.rejects(
      () =>
        dbService.awaitWriteTransaction(tx, {
          setup: () => {
            throw new Error('setup error')
          },
          normalizeError: () => {
            throw new Error('normalizer boom')
          },
        }),
      /normalizer boom/,
    )
  })

  it('getItem and getItems propagate tx errors and req.onerror', async () => {
    const db = await dbService.getDB()
    const origTx = db.transaction.bind(db)

    // Synchronous transaction throw inside unawaited Promise rejects
    db.transaction = () => {
      throw new Error('sync tx error')
    }
    try {
      await assert.rejects(() => dbService.getItem('nonexistent_err'), /sync tx error/)
      await assert.rejects(() => dbService.getItems(['a', 'b']), /sync tx error/)
    } finally {
      db.transaction = origTx
    }

    // Async req.onerror rejects (unawaited return new Promise)
    db.transaction = () => ({
      objectStore: () => ({
        get: () => {
          const req = {}
          queueMicrotask(() => {
            req.error = new Error('forced read error')
            req.onerror?.({ target: req })
          })
          return req
        },
      }),
    })
    try {
      await assert.rejects(() => dbService.getItem('err_key'), /forced read error/)
    } finally {
      db.transaction = origTx
    }
  })
})
