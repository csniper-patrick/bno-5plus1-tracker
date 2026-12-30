# Per-Profile Document Vault & Cross-Profile Document Sharing

* **Author:** Patrick Pun
* **Status:** Implemented
* **Date:** 2026-12-29

--------------------------------------------------------------------------------

## Overview

`bno-5plus1-tracker` isolates travel absences, key BNO visa dates, Life in the UK and English test records, 5-year continuous residence checklists, and UK address history per family profile. The Document Vault, however, is stored as a single global list in IndexedDB (`files` object store). Every profile displays the same uploaded files, and exporting a single profile's ZIP backup includes every file from every profile.

This design separates the Document Vault by profile on a new git branch while adding one-way cross-profile document sharing for joint household records (such as Council Tax bills and tenancy agreements). Binary file bytes stay stored once in IndexedDB (`files`, keyed by canonical SHA-256 content hash), while each profile owns its own `vaultFiles` metadata list inside `bno_tracker_documents_v1` (which `profileService.js` already swaps per profile). Single-profile ZIP export and import keep the existing `files/<folderId>/<filename>` and `files-manifest.yaml` layout for two-way backward compatibility with older versions of the app.

## The Problem

1. **Cross-profile document leakage:** Switching profiles swaps `bno_absences`, visa dates, and `bno_tracker_documents_v1`, but `useDocumentsStore.initStore()` loads all rows from the global IndexedDB `files` store via `fileStorage.getAllFilesMeta()`. One family member's personal P60, passport scan, or bank statement appears in every other profile's vault and checklist views.
2. **Broken single-profile backups:** `exportZipBackup()` packages only the active profile's `backup.yaml`, yet bundles every file from the global `files` store via `getAllFilesWithData()`. Importing a ZIP merges blobs into the global store without clearing prior files or isolating them by profile, and drops `linkedAddressId` on both export and import.
3. **Startup memory spikes and lifecycle leaks:** `fileStorage.getAllFilesMeta()` calls `store.getAll()`, reading every multi-megabyte `ArrayBuffer` into JavaScript memory just to discard `.data`. Deleting a profile or running Clear All (`documentsStore.resetAll()`) does not remove orphaned binary blobs from IndexedDB.
4. **No safe way to share household evidence:** Families on the BNO 5+1 route often rely on shared evidence (joint tenancy agreements, Council Tax bills, utility bills) while tracking different visa start dates, checklist years, and address records. Without shared blob references, users must either live with a flat vault or duplicate multi-megabyte PDFs across profiles.

## Goals

* **Per-profile vault isolation:** Each profile views, uploads, renames, moves, annotates, links, and exports only its own `vaultFiles` entries stored inside `bno_tracker_documents_v1`.
* **Zero-copy binary deduplication via canonical SHA-256:** Store each unique file's bytes once in IndexedDB `files` (`DB_VERSION = 2`) keyed by its SHA-256 hex digest (using Web Crypto with a self-contained pure-JS fallback). Block duplicate-content and duplicate-filename uploads within the active profile with a notice naming the existing file.
* **Safe one-time upgrade migration:** On first load after upgrade, run a sentinel-guarded migration (`bno_vault_migrated_v1`) after `localStorage` migration and before `profilesStore.initStore()` hydrates `profilesData`. Hash and deduplicate existing legacy `file_...` blobs to canonical SHA-256 IDs, link them into every existing profile, preserve built-in checklist links across all profiles, and strip invalid `linkedAddressId` and non-existent custom `linkedItemId` (clearing `linkedYear` whenever `linkedItemId` is stripped).
* **One-way cross-profile document sharing:** Add a dedicated `DocumentShareDialog.vue` (Options API) and shared-profile avatar chips so users can add a document link to any other profile (copying initial `name`, `folderId`, and `notes`, omitting checklist/address links, and auto-suffixing filename conflicts case-insensitively) without allowing one profile to remotely delete another profile's linked evidence.
* **Transactional garbage collection & lifecycle correctness:** Route blob deletion across file delete, profile delete, Clear All (`async resetAll()`), and ZIP replace-import through one service-layer transactional GC helper (`['app_state', 'files']`) that deletes candidate blobs only when zero profiles reference them. Fix partial-payload state bleed in `documentsStore.initStore()`, `downloadFile()` filename lookup, and `deleteDocumentItem()` unlinking.
* **Two-way backward-compatible backups:** Keep export single-profile with the existing `files/<folderId>/<filename>` and `files-manifest.yaml` layout (`backup.yaml` omits `vaultFiles`; `files-manifest.yaml` adds `linkedAddressId`, which older app versions ignore). Make ZIP import staged and rollback-safe (validating both `backup.yaml` and `files-manifest.yaml` with path-traversal checks before mutating state), replacing only the active profile's vault while standalone `.yaml` imports leave the vault untouched.
* **Zero-blob startup and profile switching:** Cache `mimeType`, `size`, and per-profile `uploadedAt` on each `vaultFiles` entry so app boot and profile switches do not read IndexedDB `files` blobs.
* **Isolated branch delivery & full test verification:** Implement all changes on a new git branch (`feat/per-profile-document-vault`) with unit, IndexedDB, migration, SHA-256 parity, GC, two-way ZIP round-trip, and Playwright E2E test coverage plus `en.js` / `zh-HK.js` i18n and documentation updates.

## Non-Goals

* **Multi-profile ZIP export or import:** Backups remain single-profile for the active profile.
* **Remote unsharing across profiles:** Profile A cannot uncheck or delete a document from Profile B via the share dialog; each profile removes documents only from its own vault.
* **Live cross-profile metadata sync:** Renaming a shared file, moving its folder, editing its notes, or changing its checklist/address links in one profile never modifies other profiles.
* **Sharing non-vault document state:** Life in the UK records, English test records, National Insurance numbers, checklist items, and UK address entries remain strictly per-profile.
* **IndexedDB schema v3 upgrade:** Keep `DB_VERSION = 2` so rolling back to an older build does not trigger `VersionError`.
* **Third-party crypto packages:** Do not add npm dependencies for SHA-256; implement the non-HTTPS fallback as a small, self-contained, test-verified utility.

## Open Questions

None. All architectural, migration, sharing, and compatibility decisions were resolved during brainstorming.

## Critical User Journeys (CUJs)

### CUJ 1: Existing Multi-Profile User Upgrades Without Data Loss

* **Given:** A user on an older app version has two profiles (`Main Applicant` active, `Spouse` untouched with `documents: null`) and three flat files in IndexedDB `files` (`file_a` linked to `year_1_council_tax`, `file_b` linked to `Main Applicant`'s `addr_1`, and `file_c` with bytes identical to `file_a`).
* **When:** The user opens the upgraded app.
* **Then:**
  * `migrateFromLocalStorage` runs before vault migration.
  * Legacy blobs are hashed to SHA-256 and deduplicated (`file_a` and `file_c` map to one canonical blob).
  * Both `Main Applicant` and `Spouse` receive `vaultFiles` referencing the canonical blobs, and `bno_vault_migrated_v1: true` commits atomically.
  * `Main Applicant` retains both its `year_1_council_tax` link and `addr_1` link; `Spouse` retains the built-in `year_1_council_tax` link while `addr_1` is stripped because `addr_1` does not exist in `Spouse`'s address history.
  * Switching to `Spouse` resets `lifeInUk`, `nationalInsurance`, `residenceChecklist`, and `addressHistory` cleanly instead of leaking `Main Applicant`'s state.

### CUJ 2: Per-Profile Upload, Isolation & Duplicate Blocking

* **Given:** A user has `Main Applicant` and `Spouse` profiles, both initialized.
* **When:** The user uploads `p60_2025.pdf` while `Main Applicant` is active, then tries to upload a renamed copy of the exact same PDF bytes (`p60_copy.pdf`), then switches to `Spouse`.
* **Then:**
  * `p60_2025.pdf` is hashed to SHA-256, stored once in `files`, and recorded in `Main Applicant`'s `vaultFiles`.
  * Uploading `p60_copy.pdf` is blocked with a localized notice naming `p60_2025.pdf` as the existing matching file.
  * Switching to `Spouse` reads zero blobs from `files` and shows an empty Document Vault (and `Spouse` can upload their own unrelated `p60_2025.pdf` without conflict).

### CUJ 3: One-Way Cross-Profile Sharing With Filename Conflict Resolution

* **Given:** `Main Applicant` has `council_tax.pdf` linked to Year 2 and `addr_1`. `Spouse` already has a different PDF named `council_tax.pdf` in their vault.
* **When:** `Main Applicant` opens the Share dialog for `council_tax.pdf` and selects `Spouse`.
* **Then:**
  * `Spouse`'s `vaultFiles` gains a reference to the same SHA-256 blob ID (zero extra bytes in `files`), carrying initial `folderId` and `notes`, with `linkedYear`, `linkedItemId`, and `linkedAddressId` set to `null`, and filename auto-suffixed to `council_tax (2).pdf`.
  * `Main Applicant`'s vault table displays `Spouse`'s avatar chip on `council_tax.pdf`.
  * Re-opening the Share dialog shows `Spouse` as already having the file (read-only); `Main Applicant` cannot remotely delete `Spouse`'s copy.

### CUJ 4: Scope-Aware Deletion, Profile Deletion & Clear All With Safe GC

* **Given:** `council_tax.pdf` (blob `H1`) is referenced by both `Main Applicant` and `Spouse`; `passport.pdf` (blob `H2`) is referenced only by `Main Applicant`.
* **When:** `Main Applicant` deletes `council_tax.pdf`, then deletes `passport.pdf` (or runs Clear All / another profile deletes `Main Applicant`).
* **Then:**
  * The delete confirmation modal for `council_tax.pdf` states that it will be removed from `Main Applicant` only and kept in 1 other profile; confirming removes only `Main Applicant`'s link and keeps blob `H1` intact in IndexedDB so `Spouse` can still preview and download it.
  * The delete confirmation modal for `passport.pdf` states that it will be permanently deleted from device storage; confirming removes the link and deletes blob `H2` from IndexedDB inside a single `['app_state', 'files']` transaction.
  * Deleting a profile or running Clear All awaits persistence and garbage-collects only blobs with zero remaining references across all profiles.

### CUJ 5: Two-Way Backward-Compatible Single-Profile ZIP Export & Staged Replace-Import

* **Given:** `Main Applicant` has `p60.pdf` (linked to `addr_1`) and shared `council_tax.pdf`; `Spouse` has `spouse_id.pdf`.
* **When:** `Main Applicant` exports a ZIP backup, then imports an older-version ZIP containing two differently named files with identical bytes (or a corrupt ZIP with an invalid manifest), and later imports a standalone `.yaml` file.
* **Then:**
  * Exported ZIP contains `Main Applicant`'s `backup.yaml` (without `vaultFiles`), `files-manifest.yaml` (with `linkedAddressId` included, containing only `p60.pdf` and `council_tax.pdf`), and `files/<folderId>/<filename>` entries—importable without error by older app versions.
  * A corrupt ZIP fails upfront during validation and leaves `Main Applicant`'s existing vault untouched.
  * A valid legacy ZIP replaces only `Main Applicant`'s `vaultFiles` (deduplicating byte-identical entries and reporting skipped duplicates), preserves `Spouse`'s blobs and `council_tax.pdf` if still referenced by `Spouse`, and GCs blobs no longer referenced anywhere.
  * Importing a standalone `.yaml` updates absences and document metadata while leaving `Main Applicant`'s `vaultFiles` intact (pruning any links whose target address or custom checklist item no longer exists).

## Technical Plan (Architecture)

### 1. Module Layering & Dependency Boundaries

To avoid circular imports between Pinia stores and IndexedDB services, all new and modified modules follow a strict unidirectional dependency stack:

```text
+-----------------------------------------------------------------------+
| UI Components (Options API / App.vue)                                 |
|   App.vue | DocumentVaultSection.vue | DocumentShareDialog.vue        |
+-----------------------------------+-----------------------------------+
                                    |
                                    v
+-----------------------------------------------------------------------+
| Pinia Stores                                                          |
|   useProfilesStore (profiles.js) ---> useDocumentsStore (documents.js)|
|   - owns profilesData &               - owns active vaultFiles        |
|     sharedDocumentProfilesMap         - zero import of profiles.js    |
+-------------------+-------------------------------+-------------------+
                    |                               |
                    v                               v
+-----------------------------------------------------------------------+
| Service Layer (zero Pinia imports)                                    |
|   profileService.js -> vaultService.js -> fileStorageService.js       |
|   zipService.js -----> vaultService.js    (uses dbService.getDB())    |
|                        dbService.js (sole IDB v2 owner + app_state)   |
+-----------------------------------+-----------------------------------+
                                    |
                                    v
+-----------------------------------------------------------------------+
| Pure Domain & Utilities (zero Pinia / zero IndexedDB imports)         |
|   constants/documents.js | constants/storageKeys.js                   |
|   utils/hash.js (SHA-256) | utils/vault.js (link strip, auto-suffix)  |
+-----------------------------------------------------------------------+
```

* **`src/constants/storageKeys.js` (New):** Exports shared IndexedDB `app_state` key constants (`ACTIVE_PROFILE_KEY`, `PROFILES_META_KEY`, `PROFILES_DATA_KEY`, `DOCUMENTS_STORAGE_KEY`, `VAULT_MIGRATED_KEY = 'bno_vault_migrated_v1'`) so `profileService.js`, `vaultService.js`, and `documents.js` share keys without circular imports.
* **`src/constants/documents.js` (New):** Single source of truth for `DEFAULT_FOLDERS`, `VALID_FOLDER_IDS`, `STANDARD_DEFAULT_ITEMS`, and `isStandardChecklistItemId(year, itemId)`. Eliminates duplicating checklist constants across `documents.js`, `vaultService.js`, and `zipService.js`.
* **`src/utils/hash.js` (New):** Exports `computeSha256Hex(arrayBuffer)` and `toCanonicalBlobId(arrayBuffer)` returning `sha256_<64-char-lowercase-hex>`. Uses `crypto.subtle.digest('SHA-256', buffer)` inside a capability check + `try/catch`, falling back to a self-contained iterative synchronous pure-JS FIPS 180-4 SHA-256 implementation (operating on `Uint8Array`/`DataView` with no recursion or spread-argument limits).
* **`src/utils/vault.js` (New):** Pure helpers for `normalizeVaultEntry(entry)`, `normalizeAllowedMimeType(mimeType, fileName)` (downgrading active content types like HTML/SVG to `'application/octet-stream'`), `resolveUniqueFilename(desiredName, existingEntries)` (case-insensitive `trim().toLowerCase()`, splits extension on the last dot while handling dotfiles like `.env` -> `.env (2)` and extensionless names like `README` -> `README (2)`, increments `(2)`, `(3)`, ...), `sanitizeVaultLinksForProfile(entries, profileDocuments)` (retains built-in checklist item links across all profiles, strips invalid `linkedAddressId` and non-existent custom `linkedItemId`, and clears `linkedYear = null` whenever `linkedItemId` is stripped), `isSafeZipRelativePath(path)` / `sanitizeFolderId(folderId)` (rejects `..`, leading `/`, `\`, and null bytes; defaults unknown folders to `'other'`), and shared file display helpers (`isPdfFile`, `getVaultFileIcon`, `getVaultFileColor`, `getVaultFolderLabel`).

### 2. Data Schemas & IndexedDB Layout (`DB_VERSION = 2`)

`dbService.js` becomes the sole owner of `getDB()` for `bno_5plus1_tracker_db` at **`DB_VERSION = 2`** (`fileStorageService.js` drops its duplicate `dbPromise` and imports `getDB` from `dbService.js`). Keeping `DB_VERSION = 2` avoids multi-tab `onblocked` hangs and rollback `VersionError` failures; omitting `folderId` on new blob records is valid in IndexedDB v2 (records without the key path are simply omitted from the non-unique `folderId` index).

#### Immutable Blob Record (`files` object store, `keyPath: 'id'`)

```text
{
  id:         "sha256_<64-char-lowercase-hex>",   // Canonical content hash
  data:       ArrayBuffer,                        // Raw bytes (0 < size <= 10 MB)
  mimeType:   "application/pdf",
  size:       245120,
  uploadedAt: "2026-12-29T20:00:00.000Z"          // First-stored timestamp
}
```

#### Per-Profile Vault Entry (`bno_tracker_documents_v1.vaultFiles[]` and `bno_profiles_data[profileId].documents.vaultFiles[]`)

```text
{
  id:              "sha256_<64-char-lowercase-hex>", // Foreign key to files.id
  name:            "Council_Tax_2025.pdf",           // Per-profile display name
  folderId:        "year_2",                         // Per-profile folder
  notes:           "Joint household bill",           // Per-profile notes
  linkedYear:      2,                                // 1..5 or null
  linkedItemId:    "year_2_council_tax",             // Checklist item ID or null
  linkedAddressId: "addr_123",                       // Address ID or null
  mimeType:        "application/pdf",                // Cached immutable scalar
  size:            245120,                           // Cached immutable scalar
  uploadedAt:      "2026-12-29T20:00:00.000Z"        // Per-profile added timestamp
}
```

Caching `mimeType`, `size`, and per-profile `uploadedAt` (~80 bytes per entry) in `vaultFiles` eliminates calling `store.getAll()` on `files` at startup or profile switch—zero binary `ArrayBuffer` bytes are read until preview, download, or ZIP export.

### 3. Startup Sequence & One-Time Upgrade Migration

```text
App.mounted()
  |
  v
profilesStore.initStore() -> profileService.bootstrapProfilesAndVault()
  |
  +-> 1. dbService.migrateFromLocalStorage(['bno_tracker_documents_v1'])
  |      (MUST run first so localStorage doc state is never overwritten)
  +-> 2. profileService.initProfiles()
  |      (ensures default profile meta exists)
  +-> 3. vaultService.migrateVaultToPerProfile()
  |      * if bno_vault_migrated_v1 === true -> no-op
  |      * streams legacy keys via getAllBlobKeys() one key at a time
  |      * hashes each blob -> canonical `sha256_<hex>` (dedups identical bytes)
  |      * drops 0-byte corrupted rows safely
  |      * writes missing canonical blobs into `files`
  |      * populates `vaultFiles` for active profile + every inactive profile
  |        (keeps built-in checklist links; strips invalid address/custom links)
  |      * single atomic ['app_state', 'files'] transaction:
  |          - writes active bno_tracker_documents_v1
  |          - writes updated bno_profiles_data
  |          - writes bno_vault_migrated_v1 = true
  |          - deletes legacy non-sha256 `file_...` keys from `files`
  +-> 4. vaultService.gcUnreferencedBlobs(null)
  |      (single startup key-only orphan sweep before interactive uploads start)
  +-> 5. profilesStore loads post-migration profilesData
         (sharedDocumentProfilesMap is immediately accurate on first boot)
  |
  v
absentsStore.initStore() -> documentsStore.initStore()
  - unconditionally resets any missing document section to defaults
    (fixes partial-object state bleed on untouched profiles)
  - hydrates uploadedFiles directly from savedData.vaultFiles (0 blob reads)
```

* **New and reset profiles:** `profileService.createProfile()`, empty profile fallback payloads, and `documentsStore.resetAll()` always initialize `vaultFiles: []` inside `documents`, preventing any future profile from appearing unmigrated.
* **Standalone store initialization (unit tests / SSR):** If `documentsStore.initStore()` runs without `profileService.initProfiles()` (for example in isolated unit tests where `bno_profiles_meta` is `null`), it still hydrates cleanly from `bno_tracker_documents_v1.vaultFiles` (defaulting to `[]`) and safely no-ops IndexedDB access during SSR.

### 4. Transactional Blob Garbage Collection & Lifecycle Flows

All blob deletions route through a single service-layer coordinator: `vaultService.gcUnreferencedBlobs(candidateBlobIds)`.

1. **Preconditions:** Returns early without deleting if `bno_vault_migrated_v1 !== true` (protects unmigrated profiles) or `candidateBlobIds` is empty.
2. **Single-transaction mark-and-delete:** Opens one `db.transaction(['app_state', 'files'], 'readwrite')` transaction, reads `bno_active_profile_id`, `bno_profiles_meta`, `bno_profiles_data`, and `bno_tracker_documents_v1`, builds `liveIds` from active `vaultFiles` plus `profilesData[p.id].documents.vaultFiles` for every `p` in `metaList` where `p.id !== activeId` (ignoring stale `profilesData[activeId]` or deleted keys), and deletes only `candidateBlobIds` absent from `liveIds`.
3. **Diagnostic return value:** Returns `{ deletedIds, retainedIds }` (IDs and counts only; zero PII).

**All 4 GC callers (every caller awaits `app_state` persistence before invoking GC):**
* `documentsStore.deleteUploadedFile(fileId)` -> removes entry from `uploadedFiles`, awaits `saveToStorage()`, calls `gcUnreferencedBlobs([fileId])`.
* `profileService.deleteProfile(profileId)` -> captures target profile's `vaultFiles` IDs before deletion, commits updated `metaList` + `profilesData`, calls `gcUnreferencedBlobs(removedIds)`.
* `documentsStore.resetAll()` (made `async`, awaited by `App.vue:confirmClearAll()` with an in-progress guard) -> captures prior `uploadedFiles` IDs, resets all document state including `uploadedFiles = []`, awaits `saveToStorage()`, calls `gcUnreferencedBlobs(priorIds)`.
* `zipService.importZipBackup(...)` -> captures prior `uploadedFiles` IDs, commits new YAML + `vaultFiles`, calls `gcUnreferencedBlobs(priorIds)`.

**Additional lifecycle fixes:**
* `profileService.duplicateProfile(profileId)` copies `sourcePayload` including `documents.vaultFiles`, sharing existing blobs at zero extra storage.
* `documentsStore.deleteDocumentItem(year, itemId)` unlinks any `vaultFiles` referencing that `(year, itemId)` (matching `deleteAddress()`) and awaits `saveToStorage()`.
* `dbService.setItem` / `setItems` and `fileStorageService.saveBlobIfAbsent` rethrow `QuotaExceededError` instead of silently falling back to ephemeral `memoryFallback`, allowing the UI to display an actionable storage-full error.

### 5. Two-Way Backward-Compatible Backup & Staged ZIP Import

```text
ZIP Export (Active Profile Only)
  documentsStore.uploadedFiles
    |-> backup.yaml          (exportFullBackup: omits vaultFiles — unchanged)
    |-> files-manifest.yaml  (active vaultFiles + linkedAddressId + zipPath)
    |-> files/<folder>/<name> (fetched via getFile(id); STORE for PDF/images)

ZIP Import (Stage -> Validate -> Commit -> Sweep)
  Stage 1: Parse & validate backup.yaml + files-manifest.yaml upfront
           (rethrow errors; reject '..' / leading '/' / '\'; validate size)
           Extract blobs -> compute sha256_<hex> -> dedup identical hashes
           in ZIP -> auto-suffix duplicate filenames
  Stage 2: Write missing blobs via saveBlobIfAbsent (track newlyWrittenIds)
  Stage 3: Commit absentsStore + async documentsStore.importDataWithVault()
           (runs sanitizeResidenceChecklist against NEW vaultFiles + awaits save)
  Stage 4: Success -> gcUnreferencedBlobs(priorBlobIds)
           Failure -> gcUnreferencedBlobs(newlyWrittenIds) & rethrow (vault intact)
```

* **Two-way compatibility guarantees:**
  * *New ZIP -> Old App:* `backup.yaml` is structurally unchanged (no `vaultFiles` key). `files/<folderId>/<filename>` layout is unchanged. `files-manifest.yaml` keeps all existing keys and adds optional `linkedAddressId`, which older `validateZipManifest` and importers safely ignore.
  * *Old ZIP -> New App:* Legacy `file_...` manifest IDs and legacy `files/<folderId>/<filename>` archives without a manifest are hashed to canonical `sha256_<hex>` IDs on import. Byte-identical entries in legacy ZIPs are deduplicated (keeping the first entry and returning `skippedDuplicates` in the import result).
  * *File-less ZIP vs. Standalone `.yaml`:* A valid `.zip` with `backup.yaml` and no files/manifest replaces the active profile's `vaultFiles` with `[]` (GC'ing unreferenced prior blobs). Importing a standalone `.yaml` leaves `vaultFiles` intact, prunes any `linkedAddressId` or custom `linkedItemId` orphaned by the newly imported addresses or checklist, and awaits `saveToStorage()`.

### 6. One-Way Document Sharing & Vault UI

* **Service & Store (`profileService.shareDocumentToProfiles` + `useProfilesStore`):**
  * `profiles.js` computes `sharedDocumentProfilesMap` (`Map<fileId, Array<ProfileMeta>>`) from `profilesData` for all `p.id !== activeProfileId` (mirroring `sharedAbsenceProfilesMap`) and exposes `getProfilesSharingDocument(fileId)` and `shareDocumentToProfiles(fileEntry, targetProfileIds)`.
  * `profileService.shareDocumentToProfiles(fileEntry, targetProfileIds)` adds a `vaultFiles` entry to each selected target profile that does not already reference `fileEntry.id`: copies `id`, `folderId`, `notes`, `mimeType`, `size`; sets `uploadedAt = new Date().toISOString()`; sets `linkedYear = null`, `linkedItemId = null`, `linkedAddressId = null`; resolves filename conflicts via `resolveUniqueFilename`; leaves already-present profiles untouched (never removes entries remotely).
* **`src/components/document/DocumentShareDialog.vue` (New, Options API):**
  * Displays file summary card (icon, filename, folder, size) and list of all other profiles (no visa-date eligibility gate).
  * Profiles already referencing `file.id` render checked and disabled with an `"Already in profile"` chip; remaining profiles are selectable checkboxes with Select All / Clear toggle.
* **`src/components/document/DocumentVaultSection.vue` (Modified, Options API):**
  * Adds conditional `"Shared With"` column (`v-if="hasMultipleProfiles"`) showing colored avatar chips with tooltips and adds a `"Share to Profile"` item to the 3-dots row menu (`v-if="hasMultipleProfiles"`).
  * Updates delete confirmation modal to check `getProfilesSharingDocument(fileId)` and display scope-aware copy (*"Remove from `<Active Profile>` only (still kept in N other profile(s))"* vs *"Permanently delete from device storage"*).
  * Fixes `downloadFile(fileMeta)` to use `fileMeta.name` (and surface an error snackbar if the blob is missing), updates `getFileIcon`/`getFileColor` calls to pass `file.name`, adds `.heic,.heif` to `allowedFileExtensions`, consolidates multi-file upload results into one summary snackbar (naming the existing conflicting file on hash or filename duplicate), and watches `profilesStore.activeProfileId` to close open per-file dialogs on profile switch.

## Alternatives Considered

### Alternative A: Copying Binary Blobs Into Every Profile on Upgrade and Duplication

* **Pros:** Complete physical isolation per profile; deleting a profile or file needs no cross-profile reference check or blob garbage collection.
* **Cons:** With a 10 MB per-file limit, copying binary blobs across 3–4 family profiles multiplies IndexedDB storage 3x–4x during upgrade and risks hitting mobile Safari storage quotas; sharing joint household PDFs (Council Tax bills, tenancy agreements) duplicates storage on every share.
* **Reason for Rejection:** Rejected by author: a shared immutable blob store with per-profile `vaultFiles` references achieves profile isolation with zero blob duplication and enables zero-copy household document sharing.

### Alternative B: Uniform Random IDs (`generateId('file')`) Without SHA-256 Content Hashing

* **Pros:** Zero hashing code and no pure-JS fallback for non-HTTPS contexts; avoids re-keying legacy `file_...` blobs on upgrade; zero risk of byte-identical entries colliding on `id` during legacy ZIP import.
* **Cons:** Cannot detect duplicate-content uploads when a user re-uploads the same PDF under a different filename; cannot deduplicate identical files independently uploaded or ZIP-imported into different profiles; importing another profile's ZIP requires remapping colliding `file_...` IDs to avoid cross-profile overwrites.
* **Reason for Rejection:** Rejected by author: prefers canonical SHA-256 fingerprints with one-time legacy re-keying so identical file bytes are detected on upload and deduplicated across profiles, migrations, and ZIP imports.

### Alternative C: Dual-ID Scheme (Keeping Legacy `file_...` IDs Alongside SHA-256 for New Uploads)

* **Pros:** Avoids reading and hashing existing legacy blobs during the first load after upgrade.
* **Cons:** Creates permanent split-brain identity: re-uploading a migrated file under a new name misses its legacy `file_...` key (bypassing duplicate detection and storing duplicate bytes), and exporting/re-importing a legacy file re-keys it to SHA-256, severing cross-profile sharing links and doubling storage.
* **Reason for Rejection:** Rejected by author: one-time legacy re-keying during sentinel-guarded upgrade eliminates dual-ID inconsistencies permanently while keeping `files` schema at `DB_VERSION = 2`.

### Alternative D: Two-Way Checkbox Share/Unshare With Remote Deletion

* **Pros:** Mirrors `AbsenceShareDialog.vue` visually and lets a user undo a share from the originating profile.
* **Cons:** Unlike absences (which two-way sync edits), document metadata (`name`, `folderId`, `notes`, checklist/address links) is profile-local. Unchecking Profile B from Profile A would silently destroy Profile B's annotations and checklist/address links (leaving Profile B's checklist marked `collected` with zero attached proof)—and because SHA-256 deduplication and profile duplication also produce shared blob IDs, Profile A could accidentally delete a document that Profile B uploaded independently.
* **Reason for Rejection:** Rejected by author: one-way "Share / Add to profile(s)" lets users share household documents safely while reserving deletion strictly to the owning profile's vault.

### Alternative E: Stripping Built-In Checklist Links on Inactive Profiles During Upgrade Migration

* **Pros:** Prevents Main Applicant's personal P60 or bank statement from attaching to other profiles' built-in Year 1–5 checklist items after upgrade.
* **Cons:** Changes pre-upgrade visibility for users who relied on flat shared files appearing on built-in checklist items across profiles, requiring them to re-link shared household items (such as Council Tax bills or tenancy agreements) manually in every secondary profile.
* **Reason for Rejection:** Rejected by author: preserving built-in checklist links across all existing profiles during migration matches pre-upgrade shared behavior, while stripping invalid `linkedAddressId` and non-existent custom `linkedItemId` prevents broken references.

### Alternative F: Merge-on-Import for ZIP Backups

* **Pros:** Preserves existing files in the active profile when importing an older or partial ZIP backup.
* **Cons:** Restoring a backup accumulates stale or previously deleted files instead of reproducing the backup snapshot, and creates ambiguous filename/link conflicts with existing vault entries.
* **Reason for Rejection:** Rejected by author: replacing the active profile's vault on ZIP import produces a clean snapshot restore while keeping other profiles and shared blobs intact (and standalone `.yaml` imports leave the vault untouched).

### Alternative G: Serializing `vaultFiles` Inside `backup.yaml`

* **Pros:** Keeps all `bno_tracker_documents_v1` fields together in one YAML file.
* **Cons:** Breaks the single-source-of-truth contract with `files-manifest.yaml`, risks conflicting with older app versions' strict schema validation, and violates the rule that standalone `.yaml` imports must leave the Document Vault untouched.
* **Reason for Rejection:** Rejected by technical compatibility requirement: keeping `backup.yaml` free of `vaultFiles` and using `files-manifest.yaml` as the sole wire carrier guarantees two-way compatibility with older app versions.

### Alternative H: Bumping IndexedDB Schema to `DB_VERSION = 3` to Drop the `folderId` Index

* **Pros:** Removes the unused `folderId` index from the `files` object store.
* **Cons:** Triggers `VersionError` if a user rolls back to an older app build or switches branches on the same browser origin, and can trigger multi-tab `onblocked` hangs during upgrade. Omitting `folderId` from new blob records is already valid in IndexedDB v2.
* **Reason for Rejection:** Rejected by rollback safety requirement: keeping `DB_VERSION = 2` avoids schema upgrade hazards with zero functional downside.

--------------------------------------------------------------------------------

## Non-Functional Requirements

* **Security & Data Privacy ([.agents/rules/security.md](../../.agents/rules/security.md)):**
  * Strictly local-first; zero external telemetry or network calls. Diagnostic summaries returned by migration, GC, and sharing services contain counts and opaque IDs only (never filenames, notes, or addresses).
  * Enforce `0 < size <= MAX_FILE_SIZE` (10 MB) on both interactive uploads and ZIP imports.
  * Reject ZIP path traversal (`..`, leading `/`, `\`, null bytes) in `validateZipManifest()` and `importZipBackup()`, normalizing unknown `folderId` values to `'other'`.
  * Revoke all temporary Blob Object URLs (`URL.revokeObjectURL`) cleanly on preview/download completion.
* **Performance, Memory & Storage Quota:**
  * Zero IndexedDB `files` reads during app startup, profile switching, sorting, or storage-total calculation (hydrated entirely from cached scalars in `vaultFiles`).
  * Pure-JS SHA-256 fallback processes buffers iteratively using `Uint8Array`/`DataView` with no recursion or argument-spread limits.
  * `exportZipBackup()` skips DEFLATE (`compression: 'STORE'`) for already-compressed media (`application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif`).
  * `QuotaExceededError` propagates to the UI as a localized warning instead of silently falling back to ephemeral RAM.
* **Rollout, Rollback & Two-Way Compatibility:**
  * Keeping `DB_VERSION = 2` avoids IndexedDB `VersionError` on branch/version rollback; `backup.yaml` and `files-manifest.yaml` + `files/<folderId>/<filename>` maintain two-way ZIP backup compatibility between old and new app versions.
  * Note: In-place browser rollback to an older app build *after* new blob-only records (without `name`/`folderId` on `files`) have been written is not supported directly via IndexedDB; users moving back to an older version should restore from a ZIP export (which is two-way compatible).

--------------------------------------------------------------------------------

### Additional Resources

* [.agents/overview.md](../../.agents/overview.md)
* [.agents/rules/coding-style.md](../../.agents/rules/coding-style.md)
* [.agents/rules/security.md](../../.agents/rules/security.md)
* [.agents/workflows/testing.md](../../.agents/workflows/testing.md)
* [.agents/workflows/git-standards.md](../../.agents/workflows/git-standards.md)

### Future Improvements

* **Per-folder filename uniqueness:** Relaxing filename uniqueness from profile-wide to `(folderId, name)` would allow distinct annual files such as `P60.pdf` across Years 1–5 without manual renaming, once older app versions' profile-wide `renameFile` check is no longer a compatibility constraint.
* **Multi-profile household bundle export:** A separate opt-in "Export All Profiles" archive format could package every profile's state and deduplicated blobs into one ZIP while keeping single-profile export as the default.
* **Explicit pre-import confirmation modal for ZIP replace:** Adding a dedicated preview modal before `.zip` import showing the file count that will replace the active profile's vault (if not already folded into `App.vue`'s import flow).

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Execution Sequence

1. **Branch creation (Prerequisite):** Create and switch to `feat/per-profile-document-vault` from clean `main` (`git checkout -b feat/per-profile-document-vault`) before making any file changes. Leave all edits uncommitted unless explicitly instructed to commit (per `.agents/workflows/git-standards.md` Rule 13).
2. **Foundations:** Add shared constants (`storageKeys.js`, `documents.js`), pure utilities (`hash.js`, `vault.js`), and unify IndexedDB connection handling in `dbService.js` + `fileStorageService.js`.
3. **Migration, GC & Stores:** Implement `vaultService.js`, integrate migration/GC into `profileService.js` and `documents.js`, fix `documentsStore.initStore()` state bleed, `deleteDocumentItem()`, and `async resetAll()`, and add `sharedDocumentProfilesMap` + `shareDocumentToProfiles` to `profiles.js`.
4. **Backup & Validation:** Harden `schemaValidationService.js` (path traversal & folder validation) and update `zipService.js` (active-profile export, `linkedAddressId`, `STORE` compression for media, staged rollback-safe import).
5. **UI & Locales:** Create `DocumentShareDialog.vue`, update `DocumentVaultSection.vue` and `App.vue`, and add paired `en.js` + `zh-HK.js` translation keys.
6. **Tests & Docs:** Add `tests/vault_profiles.test.js`, update existing unit/E2E suites, update `README.md` and `.agents/overview.md`, and run full verification commands.

### Target Files to Create/Modify

#### 1. `src/constants/storageKeys.js` (Create)

* **Type / Scope:** Shared Constants Module
* **Rationale:** Eliminates circular imports between `profileService.js`, `vaultService.js`, and `stores/documents.js` by centralizing IndexedDB `app_state` key names.
* **Proposed Changes:** Export `ACTIVE_PROFILE_KEY`, `PROFILES_META_KEY`, `PROFILES_DATA_KEY`, `DOCUMENTS_STORAGE_KEY = 'bno_tracker_documents_v1'`, and `VAULT_MIGRATED_KEY = 'bno_vault_migrated_v1'`.

#### 2. `src/constants/documents.js` (Create)

* **Type / Scope:** Shared Domain Constants Module
* **Rationale:** Provides one canonical definition of vault folders and standard 5-year checklist items so `stores/documents.js`, `utils/vault.js`, `vaultService.js`, and `zipService.js` never drift.
* **Proposed Changes:** Move `DEFAULT_FOLDERS` and `STANDARD_DEFAULT_ITEMS` out of `src/stores/documents.js`; export `VALID_FOLDER_IDS` (`Set`) and `isStandardChecklistItemId(year, itemId)`.

#### 3. `src/utils/hash.js` (Create)

* **Type / Scope:** Pure Utility Module (Zero Dependencies)
* **Rationale:** Produces deterministic SHA-256 blob IDs across both secure contexts (HTTPS/`localhost`/Node) and plain-HTTP LAN dev sessions without adding npm packages.
* **Proposed Changes:**
  * `computeSha256Hex(arrayBuffer)` -> returns 64-character lowercase hex string; tries `globalThis.crypto.subtle.digest('SHA-256', buffer)` inside a capability check + `try/catch`, falling back to `computeSha256HexFallback(uint8Array)`.
  * `computeSha256HexFallback(uint8Array)` -> exported directly for parity testing; iterative synchronous FIPS 180-4 SHA-256 operating on `Uint8Array`/`DataView` (no recursion or argument-spread calls).
  * `toCanonicalBlobId(arrayBuffer)` -> returns `sha256_<hex>`.
  * `isCanonicalBlobId(id)` -> tests `/^sha256_[0-9a-f]{64}$/`.

#### 4. `src/utils/vault.js` (Create)

* **Type / Scope:** Pure Utility Module
* **Rationale:** Centralizes deterministic vault metadata normalization, link validation, filename conflict resolution, and ZIP path safety checks for reuse across migration, sharing, store mutations, and ZIP import/export.
* **Proposed Changes:**
  * `normalizeVaultEntry(raw)` -> returns normalized `{ id, name, folderId, notes, linkedYear, linkedItemId, linkedAddressId, mimeType, size, uploadedAt }` with `folderId` clamped to `VALID_FOLDER_IDS` (fallback `'other'`).
  * `resolveUniqueFilename(desiredName, existingEntries)` -> checks case-insensitive `trim().toLowerCase()` uniqueness; splits base + extension at last `.` (treating leading dotfiles like `.env` as extensionless); loops `n = 2, 3, ...` returning `<base> (n)<ext>`.
  * `sanitizeVaultLinksForProfile(entries, profileDocuments)` -> preserves built-in checklist links (`isStandardChecklistItemId`) across all profiles; retains custom `linkedItemId` only if present in `profileDocuments.residenceChecklist[linkedYear]`; clears both `linkedItemId` and `linkedYear` to `null` when invalid; retains `linkedAddressId` only if present in `profileDocuments.addressHistory`.
  * `isSafeZipRelativePath(relPath)` -> rejects empty strings, `..` segments, leading `/` or `\`, drive prefixes, and null bytes.
  * `sanitizeFolderId(folderId)` -> returns `folderId` if in `VALID_FOLDER_IDS`, else `'other'`.

#### 5. `src/services/dbService.js` (Modify)

* **Type / Scope:** IndexedDB Core Service
* **Rationale:** Unifies IndexedDB connection ownership (removing duplicate `dbPromise` in `fileStorageService.js`), keeps `DB_VERSION = 2` for rollback safety, and stops masking `QuotaExceededError` in RAM fallback.
* **Proposed Changes:**
  * Export `DB_NAME`, `DB_VERSION` (`2`), `STORE_NAME` (`'app_state'`), `FILES_STORE` (`'files'`), and `getDB()`.
  * In `setItem` and `setItems`, detect `QuotaExceededError` (or DOMException code 22) and rethrow instead of silently falling back to `memoryFallback`.
  * Ensure `resetDBCache()` cleanly clears the shared `dbPromise` and `memoryFallback`.

#### 6. `src/services/fileStorageService.js` (Modify)

* **Type / Scope:** IndexedDB Binary Blob Service
* **Rationale:** Turns `files` store into a lazy, immutable binary blob store sharing `dbService.getDB()` and eliminates full-blob RAM scans on startup/profile switch.
* **Proposed Changes:**
  * Remove local `dbPromise` and duplicate `indexedDB.open` logic; import `getDB`, `FILES_STORE`, `isIndexedDBAvailable`, and `resetDBCache` from `dbService.js`.
  * Add `saveBlobIfAbsent(blobRecord)` (checks `store.getKey(blobRecord.id)` first to skip redundant writes; rethrows `QuotaExceededError`), `hasBlob(id)`, `getAllBlobKeys()` (key-only streaming for migration and GC), `getAllFilesWithData()` (used primarily by tests), and `clearFiles()` (for test isolation).
  * Keep `saveFile`, `getFile`, `deleteFile`, `readFileAsArrayBuffer`, `createFileURL`, `formatFileSize`, `MAX_FILE_SIZE`, `ALLOWED_MIME_TYPES`, `ALLOWED_EXTENSIONS`, and `resetFileDBCache()` (delegating to `resetDBCache()`).
  * Remove obsolete metadata/folder exports (`getAllFilesMeta`, `updateFileMeta`, `getFilesByFolder`, `deleteFilesByFolder`) since mutable metadata now lives exclusively in per-profile `vaultFiles`.

#### 7. `src/services/vaultService.js` (Create)

* **Type / Scope:** Multi-Profile Vault Migration & GC Service (Zero Pinia Imports)
* **Rationale:** Provides a single transactional owner for one-time legacy re-keying migration and blob garbage collection without circular store dependencies.
* **Proposed Changes:**
  * `migrateVaultToPerProfile()` -> idempotent; returns `{ migrated: false }` immediately if `bno_vault_migrated_v1 === true` or IndexedDB unavailable. Streams legacy keys via `getAllBlobKeys()`, computes `toCanonicalBlobId(row.data)` (skipping/dropping 0-byte corrupted rows safely), deduplicates byte-identical legacy blobs (keeping earliest `uploadedAt` and merging non-null links), writes missing canonical blobs via `saveBlobIfAbsent`, builds `vaultFiles` for active profile + all profiles in `bno_profiles_meta` (preserving built-in checklist links and running `sanitizeVaultLinksForProfile` + `resolveUniqueFilename`), and executes a single `['app_state', 'files']` `readwrite` transaction writing updated active `bno_tracker_documents_v1`, updated `bno_profiles_data`, `bno_vault_migrated_v1 = true`, and deleting legacy non-canonical `file_...` keys. Returns `{ migrated: true, rekeyedCount, dedupedCount, profileCount }`.
  * `gcUnreferencedBlobs(candidateBlobIds = null)` -> returns early if `bno_vault_migrated_v1 !== true` or candidate array is empty. Inside one `['app_state', 'files']` `readwrite` transaction, computes `liveIds` from active `bno_tracker_documents_v1.vaultFiles` + `profilesData[p.id].documents.vaultFiles` for all `p` in `metaList` where `p.id !== activeId` (ignoring stale `profilesData[activeId]` or deleted keys), deletes unreferenced candidate IDs (or all unreferenced `storedKeys` when `candidateBlobIds === null` for startup orphan sweep), and returns `{ deletedIds, retainedIds }`.

#### 8. `src/services/profileService.js` (Modify)

* **Type / Scope:** Multi-Profile Management & Sharing Service
* **Rationale:** Integrates startup migration ordering, ensures new profiles initialize `vaultFiles: []`, garbage-collects unreferenced blobs when deleting profiles, and keeps `shareDocumentToProfiles` alongside absence sharing helpers.
* **Proposed Changes:**
  * Import shared storage keys from `src/constants/storageKeys.js` (re-exporting the 3 profile key constants to preserve existing caller imports).
  * Add `bootstrapProfilesAndVault()`: runs `await dbService.migrateFromLocalStorage([DOCUMENTS_STORAGE_KEY])`, calls `initProfiles()`, runs `await vaultService.migrateVaultToPerProfile()`, runs key-only startup orphan sweep `await vaultService.gcUnreferencedBlobs(null)`, and returns `initProfiles()`.
  * Add `shareDocumentToProfiles(fileEntry, targetProfileIds)` -> one-way share only; loads `activeId`, `metaList`, and `profilesData`; for each valid `targetId !== activeId`, initializes `documents` safely if `null` (with `vaultFiles: []`), skips if `targetVaultFiles` already contains `fileEntry.id`, otherwise appends a new entry copying `id`, `folderId`, `notes`, `mimeType`, `size` with `name = resolveUniqueFilename(fileEntry.name, targetVaultFiles)`, fresh `uploadedAt`, and `linkedYear = null, linkedItemId = null, linkedAddressId = null`. Persists `bno_profiles_data` and returns `{ success, addedCount, skippedExistingCount, renamedTargets }`.
  * In `createProfile()` and empty `targetPayload` fallbacks: initialize `documents: { vaultFiles: [] }` instead of `documents: null`.
  * In `deleteProfile(profileId)`: capture the target profile's `vaultFiles` IDs before removing it from `metaList`/`profilesData`, persist the updated profile state, then await `vaultService.gcUnreferencedBlobs(removedIds)`.
  * In `duplicateProfile(profileId)`: verify `sourcePayload.documents.vaultFiles` is deep-cloned cleanly into the duplicated profile (sharing existing SHA-256 blob IDs with zero extra binary writes).

#### 9. `src/services/schemaValidationService.js` (Modify)

* **Type / Scope:** Import Validation Service
* **Rationale:** Enforces `.agents/rules/security.md` §3 path-traversal guards and manifest field validation on ZIP imports while keeping older ZIP manifests valid.
* **Proposed Changes:**
  * Extend `validateZipManifest(manifest)` to reject unsafe `entry.zipPath` (`!isSafeZipRelativePath(entry.zipPath)`), reject path traversal in `entry.folderId` or `entry.name` (`..`, leading `/`, `\`), reject `entry.size > MAX_FILE_SIZE` or negative sizes, and allow optional `linkedAddressId` (string or null).

#### 10. `src/services/zipService.js` (Modify)

* **Type / Scope:** ZIP Export & Import Service
* **Rationale:** Scopes export to the active profile only, restores `linkedAddressId` round-trip, reduces export memory/CPU via `STORE` compression for media, and makes import staged, rollback-safe, and deduplicated.
* **Proposed Changes:**
  * `exportZipBackup(absentsStore, documentsStore, profileName)`:
    * Keep `backup.yaml` via `exportFullBackup()` (no `vaultFiles` field).
    * Iterate strictly over `documentsStore.uploadedFiles`; fetch each blob via `fileStorage.getFile(entry.id)` (if a blob is missing, skip it and collect into `missingFiles` so critical tracker data can still be exported with a warning snackbar); disambiguate sanitized `zipPath` collisions within the same folder via `resolveUniqueFilename`; write `linkedAddressId: entry.linkedAddressId || null` to `files-manifest.yaml`; use `{ compression: 'STORE' }` for PDF and image MIME types and `'DEFLATE'` for YAML/TXT. Returns `{ blob, fileCount, missingFiles }`.
  * `importZipBackup(zipBlob, absentsStore, documentsStore)`:
    * **Stage 1:** Parse and validate `backup.yaml` (`parseYAML`) and `files-manifest.yaml` (`validateZipManifest`, rethrowing errors instead of swallowing them in `try/catch`). Extract blobs (supporting both manifest archives and legacy `files/<folderId>/<filename>` archives without a manifest), reject 0-byte or `> MAX_FILE_SIZE` files, compute `toCanonicalBlobId(dataBuffer)`, deduplicate byte-identical entries within the ZIP (keeping first, counting `skippedDuplicates`), normalize `folderId`, and resolve duplicate filenames via `resolveUniqueFilename`.
    * **Stage 2:** Write missing blobs via `saveBlobIfAbsent`, recording `newlyWrittenBlobIds`.
    * **Stage 3:** Capture `priorBlobIds` from active profile, apply `await documentsStore.importDataWithVault(parsedYaml, stagedVaultFiles)` FIRST (sanitizing checklist against incoming `stagedVaultFiles` and awaiting persistence so quota errors cannot half-mutate `absentsStore`), then apply `absentsStore.importYAML(parsedYaml)`.
    * **Stage 4:** On success, await `vaultService.gcUnreferencedBlobs(priorBlobIds)` and return `{ absenceCount, docsImported, filesImported, skippedDuplicates }`. On failure in Stage 2/3, await `vaultService.gcUnreferencedBlobs(newlyWrittenBlobIds)` and rethrow without mutating prior vault state.

#### 11. `src/stores/documents.js` (Modify)

* **Type / Scope:** Pinia Document & Vault Store
* **Rationale:** Moves vault metadata persistence into `bno_tracker_documents_v1.vaultFiles`, eliminates startup blob reads, fixes partial-object state bleed, adds duplicate-content detection, and makes all mutators + `resetAll()` properly async with GC.
* **Proposed Changes:**
  * Import `DEFAULT_FOLDERS` and `STANDARD_DEFAULT_ITEMS` from `src/constants/documents.js` and `DOCUMENTS_STORAGE_KEY` from `src/constants/storageKeys.js`.
  * Fix `initStore()`: unconditionally reset `lifeInUk`, `englishTest`, `nationalInsurance`, `residenceChecklist`, `addressHistory`, and `uploadedFiles` to fresh defaults whenever a key is absent from `savedData`; hydrate `uploadedFiles.value` directly from `savedData.vaultFiles` (zero reads from IndexedDB `files` store).
  * Update `saveToStorage()` to persist `vaultFiles: uploadedFiles.value` alongside the existing 5 document sections.
  * Update `uploadFile(browserFile, folderId, options)`: reject 0-byte files and `> MAX_FILE_SIZE`; check profile-wide filename uniqueness *before* reading `ArrayBuffer`; hash bytes via `toCanonicalBlobId(data)`; if `uploadedFiles.value` already contains that `id`, heal the blob in-place (`healed: true`) if missing from IndexedDB, or throw a structured error naming the existing file (`existing.name`); save blob via `saveBlobIfAbsent`; push normalized entry into `uploadedFiles.value`; call `autoPromoteChecklistStatuses()`; `await saveToStorage()`.
  * Update `deleteUploadedFile(fileId)`: remove from `uploadedFiles.value`, `await saveToStorage()`, then `await vaultService.gcUnreferencedBlobs([fileId])`.
  * Update `moveFile`, `renameFile`, `updateFileNotes`, `linkFileToChecklist`, `linkFileToAddress`, `unlinkFileFromChecklist`, `deleteAddress`, and `deleteDocumentItem` (unlinking attached files on custom checklist item deletion) to mutate `uploadedFiles.value` and `await saveToStorage()` without calling `fileStorage.updateFileMeta`.
  * Update `getFullFileRecord(fileId)` to merge the active profile's `uploadedFiles` metadata entry with the binary blob from `fileStorage.getFile(fileId)` (returning `null` if blob missing).
  * Add `async importDataWithVault(data, newVaultFiles)` for staged ZIP imports (sets `uploadedFiles.value = newVaultFiles`, runs `sanitizeResidenceChecklist` against `newVaultFiles`, runs `autoPromoteChecklistStatuses()`, and awaits `saveToStorage()`).
  * Update standalone `importData(data)` (for `.yaml` imports) to stay **synchronous** (preserving `backupService.importBackup()`), keeping `uploadedFiles.value` intact while running `sanitizeVaultLinksForProfile` against the newly imported checklist and addresses and triggering `saveToStorage()`.
  * Make `resetAll()` `async`: capture `priorIds`, reset all sections including `uploadedFiles.value = []`, `await saveToStorage()`, and `await vaultService.gcUnreferencedBlobs(priorIds)`.

#### 12. `src/stores/profiles.js` (Modify)

* **Type / Scope:** Pinia Multi-Profile Store
* **Rationale:** Exposes $O(1)$ reactive cross-profile document sharing lookups and one-way sharing actions mirroring existing absence sharing.
* **Proposed Changes:**
  * Add `sharedDocumentProfilesMap` computed `Map<fileId, Array<ProfileMeta>>` scanning `profilesData.value[p.id]?.documents?.vaultFiles` for all `p.id !== activeProfileId.value`.
  * Expose `getProfilesSharingDocument(fileId)`, `async refreshProfilesData()`, and `async shareDocumentToProfiles(fileEntry, targetProfileIds)` (calls `profileService.shareDocumentToProfiles`, refreshes `profilesData.value`, returns summary).

#### 13. `src/components/document/DocumentShareDialog.vue` (Create)

* **Type / Scope:** Vue 3 Options API Component
* **Rationale:** Keeps `DocumentVaultSection.vue` modular (matching `AbsenceShareDialog.vue` and `.agents/rules/coding-style.md` Guideline #3) and enforces one-way sharing semantics.
* **Proposed Changes:**
  * Props: `modelValue`, `file`, `otherProfiles`, `alreadySharedProfileIds`, `selectedProfileIds`.
  * Renders file summary card (icon, name, folder label, size), Select All / Clear button for unshared profiles, and list of all other profiles (no visa-date restrictions).
  * Profiles in `alreadySharedProfileIds` render checked and disabled with an `"Already in profile"` chip; remaining profiles toggle selection; Share button disabled when zero new profiles are selected.

#### 14. `src/components/document/DocumentVaultSection.vue` (Modify)

* **Type / Scope:** Vue 3 Options API Component
* **Rationale:** Surfaces per-profile sharing UI, scope-aware deletion safety, missing-blob handling, and fixes pre-existing download/upload UX defects.
* **Proposed Changes:**
  * Map `useProfilesStore`; compute `hasMultipleProfiles` and `otherProfiles`.
  * Add conditional `"Shared With"` table column (`v-if="hasMultipleProfiles"`) showing colored avatar chips with tooltips via `profilesStore.getProfilesSharingDocument(file.id)`.
  * Add `"Share to Profile"` action in the 3-dots `v-menu` (`v-if="hasMultipleProfiles"`) with `:title="$t('document.file_actions_menu')"` opening `DocumentShareDialog.vue` and reporting added/renamed counts (or `share_failed` error) via snackbar.
  * Update delete confirmation modal to display scope-aware text when `getProfilesSharingDocument(fileId).length > 0` (*"Remove from `<Profile>` only (kept in N other profile(s))"*) vs permanent deletion from device storage.
  * Fix `downloadFile(fileMeta)` to set `a.download = fileMeta.name` and display an error snackbar if `getFullFileRecord` returns `null` (also in `openFileInNewTab`).
  * Pass `file.name` as the second argument to `getFileIcon` and `getFileColor`, add `.heic,.heif` to `allowedFileExtensions`, consolidate batch upload outcomes into a single summary snackbar (naming existing matching files on duplicate content/filename), and watch `'profilesStore.activeProfileId'` to close open file dialogs on profile switch.

#### 15. `src/App.vue` (Modify)

* **Type / Scope:** Root Application Component
* **Rationale:** Ensures async Clear All persistence + GC, active-profile export clarity, and `.zip` vs `.yaml` import feedback.
* **Proposed Changes:**
  * Make `confirmClearAll()` `async` with an `isClearing` guard, awaiting `this.absentsStore.clearAbsences()` and `this.documentsStore.resetAll()`.
  * Update `exportAllData()` snackbar message to state the active profile name and exported file count.
  * Update `handleImportFileSelect()` for `.zip` to report `skippedDuplicates` when non-zero, refresh `profilesStore` metadata/data cache after import, and surface clear error messages when manifest validation or quota fails.

#### 16. `src/locales/en.js` & `src/locales/zh-HK.js` (Modify)

* **Type / Scope:** Internationalization Dictionaries
* **Rationale:** Maintains strict `en` / `zh-HK` translation parity (verified by `tests/i18n.test.js`) and cleans up the pre-existing duplicate `document.file_download` key.
* **Proposed Changes:**
  * Add paired keys for: duplicate-content error (interpolating `{existingName}`), 0-byte file error, storage-quota error, missing-blob error, `DocumentShareDialog` title/description/already-shared badge/share action/success & rename feedback, `Shared With` column header, scope-aware delete confirmation copy (remove from profile vs permanent delete), active-profile export success copy, and ZIP skipped-duplicates import suffix.
  * Remove the duplicate `document.file_download` key in both files.

#### 17. `tests/vault_profiles.test.js` (Create)

* **Type / Scope:** Unit & Emulated IndexedDB Test Suite (`node:test`)
* **Rationale:** Directly verifies every CUJ, invariant, and edge case in this design (detailed test matrix in the Verification & Test Plan below).

#### 18. `tests/indexeddb_emulation.test.js`, `tests/profiles.test.js`, `tests/validation.test.js` (Modify)

* **Type / Scope:** Existing Unit Test Suites
* **Rationale:** Aligns existing tests with the immutable blob store API, prevents `files` store bleed between test cases in `profiles.test.js`, verifies `linkedAddressId` ZIP round-trip, and tests new manifest path-traversal rules.

#### 19. `e2e/app-ui.spec.js` (Modify)

* **Type / Scope:** Playwright Browser E2E Suite
* **Rationale:** Verifies multi-profile vault isolation, duplicate-content blocking, one-way sharing with avatar chips and filename auto-suffixing, scope-aware deletion, and single-profile ZIP export/replace-import in real browser IndexedDB.

#### 20. `README.md`, `.agents/overview.md`, `.agents/rules/security.md` & `.agents/workflows/testing.md` (Modify)

* **Type / Scope:** Project, Security & Testing Documentation (`.agents/workflows/documentation.md`)
* **Rationale:** Documents per-profile Document Vault isolation, canonical SHA-256 deduplication, active-content MIME hardening, one-way cross-profile sharing, `vaultService.js`, `utils/hash.js`, `utils/vault.js`, `DocumentShareDialog.vue`, `tests/vault_profiles.test.js`, and `tests/i18n.test.js`.

---

### Verification & Test Plan

Tests follow `.agents/workflows/testing.md` Rule 9 (verify business intent and fail on regression).

#### 1. Unit & Emulated IndexedDB Test Matrix (`tests/vault_profiles.test.js` + updated suites)

| Suite / Area | Test Cases & Assertions |
|---|---|
| **SHA-256 & Pure-JS Fallback (`utils/hash.js`)** | Verify exact NIST SHA-256 vectors for 0-byte, `"abc"`, 55/56/64-byte block boundaries, and multi-block binary buffers (>128 KB). Assert bit-for-bit parity between `crypto.subtle` path and forced pure-JS fallback (`crypto.subtle = undefined` and throwing stub). Verify `toCanonicalBlobId` returns `sha256_<64-hex>`. |
| **Pure Vault Utilities (`utils/vault.js`)** | Test `resolveUniqueFilename` for case-insensitive collisions (`Bill.PDF` vs `bill.pdf`), sequential suffixes `(2)`/`(3)`, extensionless files (`README`), dotfiles (`.env`), and multi-dot names (`a.b.pdf`). Test `sanitizeVaultLinksForProfile` (retains built-in checklist links, strips invalid `linkedAddressId` and non-existent custom `linkedItemId`, clears `linkedYear` when `linkedItemId` is stripped). Test `isSafeZipRelativePath` rejects `../a.pdf`, `/etc/passwd`, `year_1\a.pdf`, and null bytes. |
| **One-Time Upgrade Migration & Re-Keying** | Seed pre-upgrade state: 2 profiles (`Main Applicant` with `addr_1` + custom item, `Spouse` untouched with `documents: null`) and 3 legacy `file_...` blobs (including 2 byte-identical blobs + links to `year_1_council_tax`, `addr_1`, and custom item). Run `initProfiles()` and assert: `localStorage['bno_tracker_documents_v1']` migrates *before* vault migration (zero data loss); legacy `file_...` keys are removed and replaced by canonical `sha256_...` blobs (2 blobs total, not 3); `bno_vault_migrated_v1 === true`; both profiles have `vaultFiles` with built-in links kept and invalid address/custom links stripped; switching to `Spouse` resets `lifeInUk`/`nationalInsurance`/`addressHistory`/`residenceChecklist` (zero state bleed); re-running `initProfiles()` is a no-op; creating a 3rd profile starts with `vaultFiles: []` and never inherits legacy blobs. |
| **Per-Profile Isolation & Duplicate Blocking** | Upload `p60.pdf` in Profile A -> assert zero `files` reads on `switchProfile` to Profile B (spy/verify `getAllBlobs` not called), Profile B sees 0 files, Profile B can upload its own `p60.pdf` with distinct bytes. In Profile A, assert uploading 0-byte file fails, uploading duplicate filename fails before hashing, and uploading identical bytes under `p60_renamed.pdf` fails with error naming `p60.pdf`. |
| **One-Way Cross-Profile Sharing** | Share `council_tax.pdf` (linked to `year_2` & `addr_1`) from Profile A to Profile B (where Profile B already has a different `council_tax.pdf`). Assert: single blob in `files`; Profile B gets `council_tax (2).pdf` with `folderId`/`notes` copied and `linkedYear`/`linkedItemId`/`linkedAddressId` all `null`; `sharedDocumentProfilesMap` lists Profile B; re-sharing to Profile B is idempotent (leaves Profile B's edits/links untouched); sharing API cannot remove Profile B's entry. |
| **Transactional Blob GC (All 4 Call Sites)** | Verify: (1) deleting a shared file in Profile A keeps blob in IndexedDB for Profile B, and deleting it in Profile B removes the blob; (2) `deleteProfile(Profile B)` deletes blobs exclusive to Profile B while retaining blobs shared with Profile A; (3) `await documentsStore.resetAll()` clears Profile A's `vaultFiles`, persists, and GCs exclusive blobs while preserving shared blobs; (4) `deleteDocumentItem` unlinks attached custom-item files; (5) GC refuses to delete if `bno_vault_migrated_v1 !== true`; (6) `duplicateProfile` shares existing blobs with zero extra `files` entries and deleting the duplicate leaves original's blobs intact. |
| **Two-Way ZIP Export/Import & Rollback Safety** | Assert `exportZipBackup` packages ONLY active profile's files, omits `vaultFiles` from `backup.yaml`, includes `linkedAddressId` in `files-manifest.yaml`, and uses `STORE` for PDF/image entries. Assert old-format ZIP (legacy `file_...` IDs, no `linkedAddressId`, plus two differently named byte-identical files) imports cleanly: hashes to `sha256_...`, deduplicates identical bytes (`skippedDuplicates: 1`), preserves custom checklist items linked to imported files, replaces only active profile's vault, preserves other profiles' shared blobs, and GCs orphaned prior blobs. Assert corrupt manifest or path-traversal (`../evil.pdf`) ZIP throws and leaves active profile's vault and `files` store completely unchanged. Assert standalone `.yaml` import leaves `vaultFiles` intact and prunes orphaned links. |
| **Error & Quota Propagation & i18n Parity** | Simulate `QuotaExceededError` on IDB write -> verify error propagates instead of silently succeeding in `memoryFallback`. Verify `tests/i18n.test.js` passes with zero missing/duplicate keys across `en.js` and `zh-HK.js`. |

#### 2. Playwright Browser E2E Scenarios (`e2e/app-ui.spec.js`)

1. **Multi-profile vault isolation & duplicate-content notice:** Upload a PDF in `Main Applicant`, attempt to re-upload the same bytes under a new filename (verify notice names existing file), create & switch to `Spouse`, verify empty vault and reload persistence.
2. **One-way sharing, filename conflict & avatar chips:** Upload a different file with the same name in `Spouse`, switch back to `Main Applicant`, open `DocumentShareDialog` via the 3-dots menu, share to `Spouse`, verify `Spouse` avatar chip appears on the row and re-opening Share shows `Spouse` as already shared (disabled). Switch to `Spouse`, verify auto-suffixed filename `(2)` and working preview/download.
3. **Scope-aware deletion & Clear All:** Delete the shared document in `Main Applicant` (verify modal shows "kept in 1 other profile"), switch to `Spouse` and verify file still downloads cleanly. Delete it in `Spouse` (verify modal shows permanent deletion).
4. **Single-profile ZIP export & replace-import:** Export ZIP for `Main Applicant`, verify ZIP contains only `Main Applicant`'s files; import into a profile with pre-existing files and confirm active profile's vault is replaced while other profile's vault remains intact.

#### 3. Verification Commands & Exit Criteria

* **Unit & IndexedDB Tests:** `npm run test:unit` — all existing and new test suites pass with 0 failures.
* **E2E Browser Suite:** `npm run test:e2e` — all Playwright specs pass cleanly across configured browsers.
* **Production SSG Build:** `npm run build` — compiles and pre-renders routes cleanly with zero errors.
* **Formatting:** `npm run format` — zero Prettier formatting drift.
* **Git Cleanliness Check:** `git branch --show-current` confirms `feat/per-profile-document-vault`; `git status` and `git diff` confirm only planned files changed and no accidental commits were created.

--------------------------------------------------------------------------------

*Drafted with EGM*
