import JSZip from 'jszip'
import { stringify, parse } from 'yaml'
import { exportFullBackup, parseYAML } from './backupService.js'
import * as fileStorage from './fileStorageService.js'
import * as vaultService from './vaultService.js'
import { validateZipManifest } from './schemaValidationService.js'
import { toCanonicalBlobId } from '../utils/hash.js'
import {
  isSafeZipRelativePath,
  normalizeAllowedMimeType,
  normalizeVaultEntry,
  resolveUniqueFilename,
  sanitizeFolderId,
} from '../utils/vault.js'

/**
 * Service for generating and parsing ZIP backup archives bundling backup.yaml,
 * files-manifest.yaml, and active profile document file blobs.
 */

/**
 * Creates a single-profile ZIP archive containing YAML backup data and ONLY
 * the active profile's stored document files.
 * Missing blobs are skipped and returned in `missingFiles` so critical tracker data
 * can still be exported.
 *
 * @param {Object} absentsStore - Pinia absents store instance.
 * @param {Object} documentsStore - Pinia documents store instance.
 * @param {string} [profileName=''] - Active profile name.
 * @returns {Promise<{ blob: Blob, fileCount: number, missingFiles: Array<{ id: string, name: string }> }>}
 */
export async function exportZipBackup(absentsStore, documentsStore, profileName = '') {
  const zip = new JSZip()

  // 1. Generate full YAML backup string (omits vaultFiles for forward/backward compatibility)
  const yamlContent = exportFullBackup(absentsStore, documentsStore, profileName)
  zip.file('backup.yaml', yamlContent, { compression: 'DEFLATE' })

  // 2. Fetch ONLY blobs referenced by the active profile's vaultFiles
  const activeVaultFiles = Array.isArray(documentsStore && documentsStore.uploadedFiles)
    ? documentsStore.uploadedFiles
    : []

  const manifest = []
  const missingFiles = []
  const filesFolder = zip.folder('files')
  const usedNamesByFolder = new Map()

  for (const entry of activeVaultFiles) {
    if (!entry || !entry.id) continue
    const blobRecord = await fileStorage.getFile(entry.id)
    if (!blobRecord || !blobRecord.data) {
      missingFiles.push({ id: entry.id, name: entry.name || entry.id })
      continue
    }

    const folderName = sanitizeFolderId(entry.folderId)
    const rawSafeName = (entry.name || 'unnamed').replace(/[/\\]/g, '_')
    let existingNames = usedNamesByFolder.get(folderName)
    if (!existingNames) {
      existingNames = []
      usedNamesByFolder.set(folderName, existingNames)
    }
    const uniqueFileName = resolveUniqueFilename(rawSafeName, existingNames)
    existingNames.push({ name: uniqueFileName })
    const zipPath = `${folderName}/${uniqueFileName}`
    const normalizedMime = normalizeAllowedMimeType(
      entry.mimeType || blobRecord.mimeType,
      entry.name,
    )
    const compression =
      normalizedMime === 'application/pdf' || normalizedMime.startsWith('image/')
        ? 'STORE'
        : 'DEFLATE'

    manifest.push({
      id: entry.id,
      name: entry.name || rawSafeName,
      folderId: folderName,
      mimeType: normalizedMime,
      size: blobRecord.data.byteLength,
      uploadedAt: entry.uploadedAt || blobRecord.uploadedAt || new Date().toISOString(),
      notes: entry.notes || '',
      linkedYear: entry.linkedYear || null,
      linkedItemId: entry.linkedItemId || null,
      linkedAddressId: entry.linkedAddressId || null,
      zipPath,
    })

    filesFolder.file(zipPath, blobRecord.data, { compression })
  }

  // 3. Store metadata manifest in zip using YAML format
  const manifestYaml = stringify(manifest)
  zip.file('files-manifest.yaml', manifestYaml, { compression: 'DEFLATE' })

  // 4. Generate ZIP blob (per-entry compression preserved)
  const blob = await zip.generateAsync({ type: 'blob' })
  return { blob, fileCount: manifest.length, missingFiles }
}

/**
 * Streams a ZIP entry with a strict byte ceiling to guard against decompression bombs.
 *
 * @param {Object} zipFileRef - JSZipObject entry.
 * @param {number} maxBytes - Maximum permitted decompressed byte length.
 * @param {string} entryName - Display name for error messages.
 * @returns {Promise<ArrayBuffer>}
 */
function readZipEntryBounded(zipFileRef, maxBytes, entryName) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let aborted = false
    const stream = zipFileRef.internalStream('uint8array')

    stream
      .on('data', (chunk) => {
        if (aborted) return
        total += chunk.byteLength
        if (total > maxBytes) {
          aborted = true
          try {
            if (typeof stream.pause === 'function') stream.pause()
          } catch {
            // ignore pause error
          }
          reject(
            new Error(
              `File "${entryName}" exceeds maximum size of ${fileStorage.formatFileSize(maxBytes)}.`,
            ),
          )
          return
        }
        chunks.push(chunk)
      })
      .on('error', (err) => {
        if (aborted) return
        aborted = true
        reject(err)
      })
      .on('end', () => {
        if (aborted) return
        const out = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) {
          out.set(chunk, offset)
          offset += chunk.byteLength
        }
        resolve(out.buffer)
      })
      .resume()
  })
}

/**
 * Resolves a manifest entry's JSZipObject, falling back to `files/<folderId>/<name>`
 * when legacy manifests omit `zipPath`.
 */
function resolveManifestZipEntry(zip, entry) {
  const candidates = []
  if (entry.zipPath) {
    if (!isSafeZipRelativePath(entry.zipPath)) {
      throw new Error(`Unsafe file path inside ZIP archive: "${entry.zipPath}".`)
    }
    candidates.push(entry.zipPath)
  } else {
    const folderId = sanitizeFolderId(entry.folderId)
    const safeName = String(entry.name || '').replace(/[/\\]/g, '_')
    if (safeName) {
      candidates.push(`${folderId}/${safeName}`)
      candidates.push(safeName)
    }
  }

  for (const relPath of candidates) {
    if (!isSafeZipRelativePath(relPath)) continue
    const match = zip.file(`files/${relPath}`)
    if (match) return match
  }
  return null
}

/**
 * Imports a ZIP archive containing backup YAML and uploaded documents.
 * Uses staged validation and entry-by-entry streaming so corrupt archives leave
 * existing vault state untouched and peak RAM stays bounded.
 *
 * Commit order on Stage 3 writes documentsStore FIRST (awaited), then absentsStore.importYAML,
 * rolling back documentsStore and newly written blobs on any failure.
 *
 * @param {Blob|File|ArrayBuffer} zipBlob - Uploaded ZIP file.
 * @param {Object} absentsStore - Pinia absents store instance.
 * @param {Object} documentsStore - Pinia documents store instance.
 * @returns {Promise<{ absenceCount: number, docsImported: boolean, filesImported: number, skippedDuplicates: number }>}
 */
export async function importZipBackup(zipBlob, absentsStore, documentsStore) {
  const startGen =
    documentsStore && typeof documentsStore.getGeneration === 'function'
      ? documentsStore.getGeneration()
      : null

  const priorBlobIds = Array.isArray(documentsStore && documentsStore.uploadedFiles)
    ? documentsStore.uploadedFiles.map((f) => f && f.id).filter(Boolean)
    : []

  const zip = await JSZip.loadAsync(zipBlob)

  // Stage 1: Validate backup.yaml and files-manifest.yaml upfront (zero blob reads)
  let yamlFile = zip.file('backup.yaml') || zip.file('backup.yml')
  if (!yamlFile) {
    const matchedFiles = zip.file(/^[^/]+\.ya?ml$/i).filter((f) => !f.name.includes('manifest'))
    if (matchedFiles.length > 0) {
      yamlFile = matchedFiles[0]
    }
  }

  let parsedYaml = null
  if (yamlFile) {
    const yamlText = await yamlFile.async('string')
    parsedYaml = parseYAML(yamlText)
  }

  const manifestFile =
    zip.file('files-manifest.yaml') ||
    zip.file('files-manifest.yml') ||
    zip.file('files-manifest.json') ||
    zip.file('files_manifest.yaml') ||
    zip.file('files_manifest.yml') ||
    zip.file('files_manifest.json')

  let rawEntries = []
  if (manifestFile) {
    const manifestText = await manifestFile.async('string')
    let manifest
    try {
      manifest = parse(manifestText)
      if (!manifest && manifestText.trim().startsWith('[')) {
        manifest = JSON.parse(manifestText)
      }
    } catch (err) {
      throw new Error('Failed to parse files-manifest in ZIP: ' + err.message)
    }

    const manifestValidation = validateZipManifest(manifest)
    if (!manifestValidation.isValid) {
      throw new Error('ZIP manifest validation error:\n- ' + manifestValidation.errors.join('\n- '))
    }

    rawEntries = manifest.map((entry) => ({
      name: entry.name,
      folderId: sanitizeFolderId(entry.folderId),
      mimeType: entry.mimeType || 'application/octet-stream',
      uploadedAt: entry.uploadedAt || new Date().toISOString(),
      notes: entry.notes || '',
      linkedYear: entry.linkedYear || null,
      linkedItemId: entry.linkedItemId || null,
      linkedAddressId: entry.linkedAddressId || null,
      zipPath: entry.zipPath || null,
    }))
  } else {
    // Legacy ZIP structure fallback: read files directly from files/ folder
    const fileEntries = zip.file(/^files\/.+/)
    for (const fileEntry of fileEntries) {
      if (fileEntry.dir) continue
      const relPath = fileEntry.name.replace(/^files\//, '')
      if (!isSafeZipRelativePath(relPath)) {
        throw new Error(`Unsafe file path inside ZIP archive: "${fileEntry.name}".`)
      }
      const parts = relPath.split('/')
      if (parts.length >= 2) {
        const folderId = sanitizeFolderId(parts[0])
        const fileName = parts.slice(1).join('_')
        rawEntries.push({
          name: fileName,
          folderId,
          mimeType: 'application/octet-stream',
          uploadedAt: new Date().toISOString(),
          notes: '',
          linkedYear: null,
          linkedItemId: null,
          linkedAddressId: null,
          zipPath: relPath,
        })
      } else if (parts.length === 1 && parts[0]) {
        rawEntries.push({
          name: parts[0],
          folderId: 'other',
          mimeType: 'application/octet-stream',
          uploadedAt: new Date().toISOString(),
          notes: '',
          linkedYear: null,
          linkedItemId: null,
          linkedAddressId: null,
          zipPath: relPath,
        })
      }
    }
  }

  // Reject empty or unrelated ZIP archives before mutating or GC'ing the active vault
  if (!yamlFile && !manifestFile && rawEntries.length === 0) {
    throw new Error(
      'Invalid ZIP archive: no backup.yaml, files-manifest.yaml, or files/ entries found.',
    )
  }

  // Stage 2: Stream extract (bounded) -> validate size -> hash -> deduplicate -> write missing blobs
  const stagedVaultFiles = []
  const seenCanonicalIds = new Set()
  const newlyWrittenBlobIds = []
  let skippedDuplicates = 0

  try {
    for (const entry of rawEntries) {
      const zipFileRef = resolveManifestZipEntry(zip, entry)
      if (!zipFileRef) {
        throw new Error(`File referenced in ZIP manifest is missing: "${entry.name}".`)
      }

      const dataBuffer = await readZipEntryBounded(
        zipFileRef,
        fileStorage.MAX_FILE_SIZE,
        entry.name,
      )
      if (dataBuffer.byteLength === 0) {
        throw new Error(`File "${entry.name}" in ZIP archive is empty (0 bytes).`)
      }

      const canonicalId = await toCanonicalBlobId(dataBuffer)
      if (seenCanonicalIds.has(canonicalId)) {
        skippedDuplicates++
        continue
      }
      seenCanonicalIds.add(canonicalId)

      const mimeType = normalizeAllowedMimeType(entry.mimeType, entry.name)
      const { written } = await fileStorage.saveBlobIfAbsent({
        id: canonicalId,
        mimeType,
        size: dataBuffer.byteLength,
        data: dataBuffer,
        uploadedAt: entry.uploadedAt || new Date().toISOString(),
      })
      if (written) {
        newlyWrittenBlobIds.push(canonicalId)
      }

      const uniqueName = resolveUniqueFilename(entry.name, stagedVaultFiles)
      stagedVaultFiles.push(
        normalizeVaultEntry({
          id: canonicalId,
          name: uniqueName,
          folderId: entry.folderId,
          notes: entry.notes,
          linkedYear: entry.linkedYear,
          linkedItemId: entry.linkedItemId,
          linkedAddressId: entry.linkedAddressId,
          mimeType,
          size: dataBuffer.byteLength,
          uploadedAt: entry.uploadedAt,
        }),
      )
    }

    // Abort if active profile switched during async extraction/hashing
    if (startGen !== null && documentsStore.getGeneration() !== startGen) {
      throw new Error('Active profile changed during ZIP import. Import cancelled.')
    }

    // Stage 3: Snapshot documentsStore, commit documentsStore FIRST, then absentsStore.importYAML
    const prevDocSnapshot =
      documentsStore && typeof documentsStore.captureSnapshot === 'function'
        ? documentsStore.captureSnapshot()
        : null

    let docsImported = false
    if (documentsStore && typeof documentsStore.importDataWithVault === 'function') {
      docsImported = await documentsStore.importDataWithVault(parsedYaml, stagedVaultFiles)
    }

    let absenceCount = 0
    if (parsedYaml && absentsStore && typeof absentsStore.importYAML === 'function') {
      try {
        const absResult = absentsStore.importYAML(parsedYaml)
        absenceCount = absResult ? absResult.count : 0
      } catch (absErr) {
        if (
          prevDocSnapshot &&
          documentsStore &&
          typeof documentsStore.restoreSnapshot === 'function'
        ) {
          await documentsStore.restoreSnapshot(prevDocSnapshot).catch((restoreErr) => {
            console.warn('Failed to restore documentsStore after importYAML error:', restoreErr)
          })
        }
        throw absErr
      }
    }

    // Stage 4 (Success): GC prior unreferenced candidate blob IDs
    await vaultService.gcUnreferencedBlobs(priorBlobIds)

    return {
      absenceCount,
      docsImported: !!docsImported,
      filesImported: stagedVaultFiles.length,
      skippedDuplicates,
    }
  } catch (err) {
    // Stage 4 (Rollback): Clean up blobs newly written during this failed import
    if (newlyWrittenBlobIds.length > 0) {
      try {
        await vaultService.gcUnreferencedBlobs(newlyWrittenBlobIds)
      } catch (gcErr) {
        console.warn('Failed to roll back newly written blobs after ZIP import error:', gcErr)
      }
    }
    throw err
  }
}

export const DOWNLOAD_REVOKE_DELAY_MS = 5000

/**
 * Triggers a direct browser download using a temporary anchor element and deferred URL revocation.
 *
 * @param {Blob} blob - Archive Blob to download.
 * @param {string} filename - Target .zip filename.
 * @param {Object} env - Resolved browser globals.
 */
function triggerDirectDownload(blob, filename, { documentObj, urlObj, setTimeoutFn }) {
  if (
    !urlObj ||
    typeof urlObj.createObjectURL !== 'function' ||
    typeof urlObj.revokeObjectURL !== 'function' ||
    !documentObj ||
    typeof documentObj.createElement !== 'function' ||
    !documentObj.body ||
    typeof documentObj.body.appendChild !== 'function' ||
    typeof documentObj.body.removeChild !== 'function'
  ) {
    throw new Error('Browser download APIs are unavailable in this environment.')
  }

  const url = urlObj.createObjectURL(blob)
  const revokeUrl = () => {
    try {
      urlObj.revokeObjectURL(url)
    } catch (revokeErr) {
      console.warn('Failed to revoke temporary backup URL:', revokeErr)
    }
  }

  let link = null
  let isAppended = false
  try {
    link = documentObj.createElement('a')
    link.href = url
    link.download = filename
    documentObj.body.appendChild(link)
    isAppended = true
    link.click()
  } finally {
    if (isAppended && link) {
      try {
        documentObj.body.removeChild(link)
      } catch (cleanupErr) {
        console.warn('Failed to remove temporary download link:', cleanupErr)
      }
    }
    if (typeof setTimeoutFn === 'function') {
      try {
        const timer = setTimeoutFn(revokeUrl, DOWNLOAD_REVOKE_DELAY_MS)
        timer?.unref?.()
      } catch (timerErr) {
        console.warn('Failed to schedule backup URL revocation, revoking immediately:', timerErr)
        revokeUrl()
      }
    } else {
      revokeUrl()
    }
  }
}

/**
 * Delivers a generated ZIP backup via the Web Share API when file sharing is supported,
 * falling back to a direct browser download otherwise or if sharing is cancelled or fails.
 *
 * @param {Blob} blob - Generated ZIP archive Blob.
 * @param {string} filename - Target .zip filename.
 * @param {Object} [env={}] - Optional browser globals override for testing.
 * @returns {Promise<{ method: 'share' | 'download' }>}
 */
export async function shareOrDownloadZipBackup(blob, filename, env = {}) {
  const { navigatorObj, documentObj, urlObj, FileCtor, setTimeoutFn } = {
    navigatorObj: typeof navigator !== 'undefined' ? navigator : undefined,
    documentObj: typeof document !== 'undefined' ? document : undefined,
    urlObj: typeof URL !== 'undefined' ? URL : undefined,
    FileCtor: typeof File !== 'undefined' ? File : undefined,
    setTimeoutFn:
      typeof globalThis !== 'undefined' && typeof globalThis.setTimeout === 'function'
        ? (fn, ms) => globalThis.setTimeout(fn, ms)
        : undefined,
    ...env,
  }

  const canAttemptShare =
    typeof FileCtor === 'function' &&
    Boolean(navigatorObj) &&
    typeof navigatorObj.share === 'function' &&
    typeof navigatorObj.canShare === 'function'

  if (canAttemptShare) {
    let shareData = null
    let canShare = false
    try {
      const file = new FileCtor([blob], filename, { type: 'application/zip' })
      shareData = { files: [file] }
      canShare = Boolean(navigatorObj.canShare(shareData))
    } catch (err) {
      console.warn('Web Share preparation failed, falling back to direct download:', err)
      canShare = false
    }

    if (canShare) {
      try {
        await navigatorObj.share(shareData)
        return { method: 'share' }
      } catch (err) {
        if (!err || err.name !== 'AbortError') {
          console.warn('Web Share failed, falling back to direct download:', err)
        }
      }
    }
  }

  triggerDirectDownload(blob, filename, { documentObj, urlObj, setTimeoutFn })
  return { method: 'download' }
}
