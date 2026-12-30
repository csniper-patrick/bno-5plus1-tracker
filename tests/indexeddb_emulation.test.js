import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill window for Node.js test environment before importing fake-indexeddb
if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis
}

import 'fake-indexeddb/auto'

import * as dbService from '../src/services/dbService.js'
import * as fileStorage from '../src/services/fileStorageService.js'
import { setActivePinia, createPinia } from 'pinia'
import { useAbsentsStore } from '../src/stores/absents.js'
import { useDocumentsStore } from '../src/stores/documents.js'
import { exportZipBackup, importZipBackup } from '../src/services/zipService.js'

describe('IndexedDB Emulation & Storage Unit Tests', () => {
  beforeEach(async () => {
    await dbService.clear()
    await fileStorage.clearFiles()
    fileStorage.resetFileDBCache()
  })

  it('should detect simulated IndexedDB as available in Node test runner', () => {
    assert.strictEqual(dbService.isIndexedDBAvailable(), true)
    assert.notStrictEqual(globalThis.indexedDB, undefined)
    assert.notStrictEqual(globalThis.indexedDB, null)
  })

  it('should store, retrieve, and delete items from emulated IndexedDB app_state store', async () => {
    await dbService.setItem('test_key_1', { name: 'BNO Tracker', year: 2026 })
    const val = await dbService.getItem('test_key_1')

    assert.deepStrictEqual(val, { name: 'BNO Tracker', year: 2026 })

    await dbService.removeItem('test_key_1')
    const valAfterDelete = await dbService.getItem('test_key_1')
    assert.strictEqual(valAfterDelete, null)
  })

  it('should store, deduplicate, retrieve, and delete immutable binary blobs in IndexedDB files store', async () => {
    const textData = new TextEncoder().encode('Sample PDF Binary Content').buffer
    const otherData = new TextEncoder().encode('Different Content').buffer

    const blobRecord = {
      id: 'sha256_' + 'a'.repeat(64),
      mimeType: 'application/pdf',
      size: textData.byteLength,
      data: textData,
      uploadedAt: new Date().toISOString(),
    }

    // 1. Save immutable blob only if absent
    const firstWrite = await fileStorage.saveBlobIfAbsent(blobRecord)
    assert.strictEqual(firstWrite.written, true)
    assert.strictEqual(await fileStorage.hasBlob(blobRecord.id), true)

    // Re-saving same key does not rewrite
    const secondWrite = await fileStorage.saveBlobIfAbsent({ ...blobRecord, data: otherData })
    assert.strictEqual(secondWrite.written, false)

    // 2. Inspect keys without reading binary payloads
    const keys = await fileStorage.getAllBlobKeys()
    assert.deepStrictEqual(keys, [blobRecord.id])

    // 3. Fetch blob with binary data (original bytes preserved)
    const fetchedFile = await fileStorage.getFile(blobRecord.id)
    assert.strictEqual(fetchedFile.mimeType, 'application/pdf')
    assert.strictEqual(fetchedFile.data.byteLength, textData.byteLength)
    assert.strictEqual(new TextDecoder().decode(fetchedFile.data), 'Sample PDF Binary Content')

    // 4. Delete blob
    await fileStorage.deleteFile(blobRecord.id)
    assert.strictEqual(await fileStorage.hasBlob(blobRecord.id), false)
    assert.deepStrictEqual(await fileStorage.getAllBlobKeys(), [])
  })

  it('should clear all blobs cleanly via clearFiles()', async () => {
    await fileStorage.saveBlobIfAbsent({
      id: 'sha256_' + '1'.repeat(64),
      mimeType: 'application/pdf',
      size: 16,
      data: new ArrayBuffer(16),
      uploadedAt: new Date().toISOString(),
    })
    await fileStorage.saveBlobIfAbsent({
      id: 'sha256_' + '2'.repeat(64),
      mimeType: 'image/png',
      size: 32,
      data: new ArrayBuffer(32),
      uploadedAt: new Date().toISOString(),
    })

    assert.strictEqual((await fileStorage.getAllBlobKeys()).length, 2)
    await fileStorage.clearFiles()
    assert.strictEqual((await fileStorage.getAllBlobKeys()).length, 0)
  })
})

describe('End-to-End Emulated ZIP Archive Backup & Restore Unit Tests', () => {
  let absentsStore
  let documentsStore

  beforeEach(async () => {
    await dbService.clear()
    await fileStorage.clearFiles()
    fileStorage.resetFileDBCache()
    setActivePinia(createPinia())
    absentsStore = useAbsentsStore()
    documentsStore = useDocumentsStore()
    await absentsStore.initStore()
    await documentsStore.initStore()
    absentsStore.clearAbsences()
    await documentsStore.resetAll()
  })

  it('should export full ZIP archive (including binary files from emulated IndexedDB) and restore completely', async () => {
    // 1. Setup Absence & Address records
    absentsStore.setVisaAndArrivalDates({
      visaStartDate: '2022-01-01',
      visaExpiryDate: '2027-01-01',
      ukArrivalDate: '2022-01-15',
    })

    absentsStore.addAbsence({
      startDate: '2023-06-01',
      endDate: '2023-06-15',
      dest: 'Switzerland',
    })

    documentsStore.addAddress({
      addressLine1: '221B Baker Street',
      city: 'London',
      postcode: 'NW1 6XE',
      startDate: '2022-01-15',
      isCurrent: true,
      housingStatus: 'rented',
    })

    const addrId = documentsStore.addressHistory[0].id

    // 2. Upload Binary File to Vault backed by emulated IndexedDB
    const binaryData = new TextEncoder().encode('Tenancy Agreement binary document data').buffer
    const mockBlob = new Blob([binaryData], { type: 'application/pdf' })
    const mockFile = new File([mockBlob], 'BakerStreetTenancy.pdf', { type: 'application/pdf' })

    const uploaded = await documentsStore.uploadFile(mockFile, 'addresses', {
      linkedAddressId: addrId,
      notes: 'London tenancy agreement scan',
    })

    assert.strictEqual(documentsStore.uploadedFiles.length, 1)
    assert.strictEqual(uploaded.name, 'BakerStreetTenancy.pdf')

    // 3. Export ZIP Archive containing backup.yaml, files-manifest.yaml, and binary files
    const { blob, fileCount } = await exportZipBackup(absentsStore, documentsStore)
    assert.strictEqual(fileCount, 1)
    assert.strictEqual(blob instanceof Blob, true)

    // 4. Reset Stores and Clear Emulated IndexedDB Storage
    await documentsStore.resetAll()
    absentsStore.clearAbsences()
    await dbService.clear()
    await fileStorage.clearFiles()
    fileStorage.resetFileDBCache()

    assert.strictEqual(documentsStore.addressHistory.length, 0)
    assert.strictEqual(documentsStore.uploadedFiles.length, 0)

    // 5. Restore from exported ZIP File (convert blob to arrayBuffer for JSZip)
    const zipArrayBuffer = await blob.arrayBuffer()
    const result = await importZipBackup(zipArrayBuffer, absentsStore, documentsStore)
    await documentsStore.initStore()

    assert.strictEqual(result.docsImported, true)
    assert.strictEqual(result.filesImported, 1)

    // 6. Verify restored store state, linkedAddressId, and binary file contents in emulated IndexedDB
    assert.strictEqual(absentsStore.visaStartDate, '2022-01-01')
    assert.strictEqual(documentsStore.addressHistory.length, 1)
    assert.strictEqual(documentsStore.addressHistory[0].addressLine1, '221B Baker Street')

    assert.strictEqual(documentsStore.uploadedFiles.length, 1)
    assert.strictEqual(documentsStore.uploadedFiles[0].name, 'BakerStreetTenancy.pdf')
    assert.strictEqual(documentsStore.uploadedFiles[0].linkedAddressId, addrId)

    const restoredBinary = await fileStorage.getFile(documentsStore.uploadedFiles[0].id)
    assert.notStrictEqual(restoredBinary, null)
    assert.strictEqual(new TextDecoder().decode(restoredBinary.data), 'Tenancy Agreement binary document data')
  })
})
