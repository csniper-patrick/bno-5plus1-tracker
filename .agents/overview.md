# System Overview & Architecture - BNO 5+1 Tracker

## Project Overview

**bno-5plus1-tracker** is an unofficial, 3rd-party Vue 3 web application designed for UK British National (Overseas) (BNO) visa holders to track, calculate, and manage their travel absence days, qualifications, continuous residence evidence, and address history on the "5+1" route toward Indefinite Leave to Remain (ILR / Settlement) and British Citizenship (Naturalisation).

_Note: This application is an independent 3rd-party tool provided for personal tracking purposes only. It is not affiliated with, endorsed by, or connected to the UK Home Office or UK Government._

---

## Key Regulations & Application Data Tracked

1. **Full-Day Absence Rule**: Departure (start) and return (end) dates are partially spent in the UK and are excluded. Only complete 24-hour calendar days spent entirely abroad count as days absent.
2. **Rolling 12-Month Limit & 5-Year Sliding Window (ILR)**: Maximum **180 days** absent in any continuous rolling 12-month period during the 5-year qualifying period. If the 180-day rule cannot be satisfied within the baseline 5 years, the qualifying period automatically shifts/delays forward to the earliest subsequent compliant 5-year window, flagged with a yellow **"Delayed"** warning and active period peak scanning.
3. **5-Year Qualifying Period & Visa Expiry**: Calculated from BNO Visa Start Date or initial UK Arrival Date. Supports an optional **Visa Expiry Date** (defaults to 5 years after visa start), catering to 30-month initial visas or custom extensions, displaying extension warning alerts if visa expiry precedes the earliest ILR settlement date, and displaying a dynamic countdown in brackets (`X yrs to go`, `X mos to go`, or `X days to go`) for future dates.
4. **Auto UK Arrival Sync**: Automatic generation/updating of initial arrival absence record if UK Arrival Date > BNO Visa Start Date.
5. **Earliest Application Dates Countdown**: Applications for ILR can be submitted up to **28 days** prior to completing 5-year continuous residence. Both Earliest ILR Application Date and Earliest Naturalisation Date display a dynamic countdown in brackets for future dates showing the single most significant non-zero unit.
6. **Naturalisation Chaining & Absence Limits**:
   - Baseline Naturalisation target date automatically inherits `ilrTargetDate + 1 year` when ILR is delayed (or uses explicit `ilrApprovedDate` when available), with an inclusive lower bound of today (UTC midnight) so past candidate application dates are bounded to today.
   - Maximum **450 days** absent in the 5 years prior to naturalisation application.
   - Maximum **90 days** absent in the final 12 months prior to naturalisation application.
   - Physical Presence Requirement: Applicants must be physically present in the UK on the exact date 5 years prior to application. If the start date falls on an absent day, the start date automatically shifts to the earliest subsequent day present in the UK.
7. **Life in the UK & English Language (B1/B2) Tests**: Status, test dates, test centers, unique reference numbers (URN), and qualification pathways. The required CEFR level dynamically switches between B1 and provisional B2 (from `2028-03-01` per UIN 48899) based on the applicant's ILR approved or earliest application date, with level-specific UKVI SELT test options and mismatch detection.
8. **National Insurance Number (NI) Tracking**: Record NIN format in standard UK space-delimited layout (`QQ 12 34 56 A`), with automatic status promotion to "Received" upon entering an NI number.
9. **5-Year Continuous Residence Checklist**: Supporting evidence checklists (Council tax, P60s, bank statements, utilities) structured across Years 1 to 5.
10. **UK Address History Log**: Full residential address entries (Move-in/out dates, postcode, tenure type) required for Home Office SET(O) and Naturalisation AN applications.
11. **Per-Profile Document Vault & One-Way Sharing**: Drag-and-drop file storage (PDFs, images, text up to 10 MB) isolated per profile via `vaultFiles` metadata inside `bno_tracker_documents_v1`. Underlying binary blobs in IndexedDB `files` are content-addressed and immutable (`sha256_<64-hex>`), deduplicated on upload/import, and shared one-way across profiles via `DocumentShareDialog.vue` without duplicating stored bytes. Transactional garbage collection deletes a blob only when zero profiles reference it.
12. **User Guide & Operation Manual (`InstructionView.vue`)**: Step-by-step interactive manual with desktop/mobile screenshot toggle, detailed feature steps (Key Dates, Absences, Documents/NIN, Backups), and an extended FAQ section.
13. **Unified ZIP Backup & Flexible Import**: One-click export packaging structured data (`backup.yaml`), file manifest index (`files-manifest.yaml`), and binary document files in a folder hierarchy (`files/<folderId>/<filename>`), delivered via the native Web Share API (`navigator.share`) when supported with automatic direct-download fallback. Import handles both `.zip` archives and standalone `.yaml` files.
14. **Multi-Profile Management & Companion Absence Sharing**: Independent data environments per family member with cross-profile travel sharing (`syncSharedAbsenceProfiles`), Visa Start & UK Arrival Date eligibility validation (`isProfileShareable`), two-way real-time edit synchronization (`syncUpdatedAbsenceAcrossProfiles`), and companion avatar chip indicators in the expanded records table with dynamic column visibility.
15. **Search Engine Optimization (SEO) & Social Sharing Cards**:
    - Route-level metadata (`<title>`, `<meta name="description">`, keywords, canonical `<link>`) injected via `@unhead/vue` and static site generation (`vite-ssg`).
    - 1200×630px high-resolution Open Graph social preview banner (`og-image.png` / `og-image.svg`) featuring the official app favicon and Union Jack branding.
    - Schema.org JSON-LD structured data: `WebApplication` on `/`, `BreadcrumbList` on `/documents`, `FAQPage` on `/reference`, and `HowTo` + `FAQPage` on `/instruction`.
    - Dynamic `CI_PAGES_URL` integration: Automatically resolves deployment URLs from GitLab CI environment variables, dynamically generating XML sitemaps (`sitemap.xml`) and crawler rules (`robots.txt`) at build time.
16. **Curated Official Guidance & Verified NGO Social Channels (`ReferenceView.vue`)**:
    - Curated repository of 40+ official UK Government immigration guidance rules, caseworker decision manuals, statutory residence tax publications, and verified non-profit NGO resources.
    - Verified NGO Social Channels: Direct access to verified social media handles and channels for non-government organizations and community support groups.
    - Centralized platform configuration (`SOCIAL_PLATFORM_CONFIG` in `src/constants/social.js`) and instant keyword search and category filtering.

---

## Tech Stack & Dependencies

- **Framework**: Vue 3 (Options API across views, subcomponents in `src/components/absence/` and `src/components/document/`, and global components `App.vue`, `ProfileDrawerSection.vue`, and `ReloadPrompt.vue`)
- **SEO & Head Management**: `@unhead/vue` v3 / `unhead` with pre-rendering support via `vite-ssg`
- **Internationalization**: `vue-i18n` v11 (`src/locales/en.js` & `src/locales/zh-HK.js`, `src/plugins/i18n.js`) with top bar language switcher button (`EN` / `繁`) and `localStorage` preference persistence (`bno_tracker_locale`)
- **State Management**: Pinia (`useAbsentsStore` in `absents.js`, `useDocumentsStore` in `documents.js`, `useProfilesStore` in `profiles.js`)
- **UI Framework**: Vuetify 4 (`vuetify`, `@mdi/font`) with 3-dots vertical action menus (`v-menu`) on table rows
- **PWA & Caching**: Progressive Web App via `vite-plugin-pwa` with `ReloadPrompt.vue` component
- **Build System**: Vite 8 with `@vitejs/plugin-vue`, `vite-plugin-vuetify`, `@vitejs/plugin-vue-jsx`, `vite-ssg`
- **Routing**: Vue Router 5 (`/` for Absence Tracker, `/documents` for Document Tracker, `/reference` for Official Guidance, `/instruction` & `/guide` for User Guide & Operation Manual, `/info` for Project Overview)
- **YAML Engine**: `yaml` package (`Document`, `parse`, `stringify`) for commented YAML backups and manifest serialization
- **ZIP Engine**: `jszip` for creating and parsing `.zip` backup archives containing `backup.yaml`, `files-manifest.yaml`, and document file blobs
- **Formatter & Test Runner**: Prettier 3 & Node.js native test runner (`node --test tests/*.test.js`)

---

## Workspace Structure

```text
bno-5plus1-tracker/
├── AGENTS.md                  # Minimal entry point / context router
├── .agents/                   # Modular rules, workflows & documentation
│   ├── overview.md            # System architecture & core philosophy
│   ├── references.md          # Official UK Government & verified NGO links
│   ├── rules/                 # Constraints, syntax & guardrails
│   │   ├── coding-style.md
│   │   ├── security.md
│   │   ├── dependencies.md
│   │   └── ui-styling.md
│   ├── workflows/             # Multi-step runbooks & SOPs
│   │   ├── deployment.md
│   │   ├── testing.md
│   │   ├── git-standards.md
│   │   ├── screenshots.md
│   │   └── documentation.md
│   ├── skills/                # Agent skills & procedural knowledge
│   │   └── simple-english/    # ASD-STE100 plain English writing skill & references
│   └── personas/              # Role-specific directives
│       ├── reviewer.md
│       └── test-engineer.md
├── .gitlab-ci.yml             # GitLab CI/CD pipeline for GitLab Pages deployment
├── .devcontainer/             # Dev container settings
├── .vscode/                   # VS Code workspace settings
├── e2e/                       # Playwright E2E UI & screenshot generation tests
│   ├── app-ui.spec.js                             # E2E application user flow & UI test suite
│   └── generate-instruction-screenshots.spec.js   # Automated desktop & mobile user guide screenshot generator
├── public/                    # Static assets, PWA icons, OG social banner & instruction screenshots
│   ├── instructions/          # User guide screen captures (step*.png & narrow_step*.png)
│   ├── og-image.png           # 1200x630px high-resolution Open Graph social preview banner
│   └── og-image.svg           # Vector source for Open Graph social banner
├── src/
│   ├── assets/                # Global stylesheets (main.css)
│   ├── components/            # Vue UI components
│   │   ├── absence/           # Modular Absence Tracker subcomponents (Options API)
│   │   │   ├── AbsenceFormCard.vue               # Multi-stop graph timeline flow editor
│   │   │   ├── AbsenceOverviewHeader.vue         # Title card & BNO Visa overview header
│   │   │   ├── AbsenceRecordsTable.vue           # Absence list with full/compact timeline modes
│   │   │   ├── AbsenceRuleStatusCards.vue        # ILR rolling 180-day & Citizenship 450/90-day status cards
│   │   │   ├── AbsenceShareDialog.vue            # Companion profile journey sharing modal
│   │   │   ├── DateRangeQueryCard.vue            # Segment Tree custom range query tool
│   │   │   └── KeyDatesDialog.vue                # Key Visa start, expiry, arrival & ILR dates modal
│   │   ├── document/          # Modular Document Readiness subcomponents (Options API)
│   │   │   ├── AddressHistorySection.vue         # UK address history table & add/edit/delete modals
│   │   │   ├── DocumentAttachedFilesDialog.vue   # Attached files viewer modal
│   │   │   ├── DocumentDeleteDialog.vue          # File deletion confirmation modal
│   │   │   ├── DocumentHeaderCard.vue            # Readiness circular chart & requirement summaries
│   │   │   ├── DocumentLinkDialog.vue            # File-to-checklist/address link modal
│   │   │   ├── DocumentMoveDialog.vue            # Move file to folder modal
│   │   │   ├── DocumentNotesDialog.vue           # File notes editor modal
│   │   │   ├── DocumentRenameDialog.vue          # File rename modal
│   │   │   ├── DocumentShareDialog.vue           # One-way cross-profile document sharing modal
│   │   │   ├── DocumentUploadDialog.vue          # Drag-and-drop file upload modal
│   │   │   ├── DocumentVaultSection.vue          # Document vault with dropzone, table & file modals
│   │   │   ├── EnglishLanguageCard.vue           # Dynamic English B1/B2 requirement, SELT tests & status
│   │   │   ├── LifeInUkCard.vue                  # Life in the UK test status, date & URN
│   │   │   ├── NationalInsuranceCard.vue         # NIN status toggle & auto-formatting input
│   │   │   └── ResidenceChecklistSection.vue     # 5-Year continuous residence accordion & custom items
│   │   ├── ProfileDrawerSection.vue              # Side drawer multi-profile selector & management
│   │   └── ReloadPrompt.vue                      # PWA service worker update notification prompt
│   ├── constants/             # Domain constants & configuration
│   │   ├── documents.js       # Default vault folders, allowed MIME types & built-in checklist IDs
│   │   ├── english.js         # Dynamic B1/B2 cutoffs, GOV.UK SELT catalog & migration helpers
│   │   ├── pwa.js             # Workbox precache & runtime caching configuration
│   │   ├── references.js      # Curated official guidance & community link catalog
│   │   ├── social.js          # Verified NGO social platform metadata & WCAG colors
│   │   └── storageKeys.js     # Shared IndexedDB app_state storage key constants
│   ├── locales/               # i18n translation dictionaries (en.js, zh-HK.js)
│   ├── plugins/               # Vuetify 4 theme & i18n setup (vuetify.js, i18n.js)
│   ├── router/                # Vue Router definitions (index.js)
│   ├── services/              # Services & Data I/O
│   │   ├── dbService.js               # IndexedDB initialisation & v2 schema migration
│   │   ├── fileStorageService.js      # IndexedDB immutable blob CRUD service ('files' object store)
│   │   ├── vaultService.js            # Legacy vault migration & transactional blob GC
│   │   ├── backupService.js           # YAML export/import service with node-level comments
│   │   ├── zipService.js              # JSZip backup archiving & extraction service
│   │   ├── profileService.js          # Multi-profile management & data swapping engine
│   │   └── schemaValidationService.js # Strict YAML & backup schema validation engine
│   ├── stores/                # Pinia stores (absents.js, documents.js, profiles.js)
│   ├── utils/                 # Modular utilities (absence.js, date.js, document.js, hash.js, vault.js, segmentTree.js, seo.js, format.js, id.js)
│   ├── views/                 # Page views (AbsenceView.vue, DocumentView.vue, ReferenceView.vue, InstructionView.vue)
│   ├── App.vue                # Main application layout with right navigation drawer & language switcher
│   └── main.js                # App initialization entrypoint with i18n plugin setup
├── tests/                     # Automated unit tests
│   ├── tracker.test.js                # Core absence store, segment tree & backup unit tests
│   ├── profiles.test.js               # Multi-profile isolation, swapping & companion sync tests
│   ├── components_and_e2e.test.js     # E2E user flows & binary file upload integration tests
│   ├── english.test.js                # Dynamic B1/B2 English requirement, SELT catalog & migration tests
│   ├── i18n.test.js                   # Locale dictionary key parity, orphan & duplicate-key tests
│   ├── indexeddb_emulation.test.js    # IndexedDB app_state & files object store tests
│   ├── vault_profiles.test.js         # Per-profile vault isolation, sharing, migration & GC tests
│   ├── reference.test.js              # Reference guidance links & category tests
│   ├── seo.test.js                    # SEO metadata, dynamic CI_PAGES_URL, sitemap.xml & Schema.org JSON-LD tests
│   ├── services_edge_cases.test.js    # Service layer error & boundary edge-case tests
│   ├── stores_edge_cases.test.js      # Pinia store edge-case & rule-boundary tests
│   ├── utils_and_constants.test.js    # Utilities, constants & display helper tests
│   ├── validation.test.js             # Strict YAML schema validation & date utility edge case tests
│   ├── zip_share.test.js              # Web Share API & direct-download fallback tests
│   └── pwa.test.js                    # PWA Workbox precache query parameter & runtime font/image caching tests
├── index.html                 # HTML entry template
├── package.json               # Project dependencies and scripts
├── playwright.config.js       # Playwright configuration with testIgnore isolation
└── vite.config.js             # Vite build setup with Vuetify & VitePWA plugins
```

---

## Key Modules & Technical Architecture

### 1. High-Performance Absence Segment Tree ([segmentTree.js](../src/utils/segmentTree.js))

To evaluate arbitrary date ranges efficiently over a 20-year period (native power-of-2 capacity of 8,192 days, $\approx 22.4$ years):

- A **canonical power-of-2 iterative Segment Tree** operating on standard **0-indexed day offsets** ($[0, \text{cap} - 1]$ from Visa Start Date), backed by an `Int32Array` buffer of size $2 \times \text{cap} = 16,384$ (where $\text{cap} = 8,192 = 2^{13}$, leaves positioned at contiguous indices $\text{cap} + \text{idx}$).
- **Direct Arithmetic Point Access**: Provides $O(1)$ point queries via direct arithmetic (`cap + idx`) without auxiliary lookup tables or recursive initializations.
- **Fast Date-to-Date Range Queries & Violation-Jump Shifting**: Enables exact calendar 12-month and 5-year qualifying period evaluations in `useAbsentsStore` (`calcPeak12MoInWindow`, `ilrQualifyingPeriod`, and `naturalizationQualifyingPeriod`) via non-recursive $O(\log K)$ branchless range queries (`query(currStartIdx, currEndIdx)`), naturally accounting for leap year variations (365 or 366 days for 12 months, 1,826 or 1,827 days for 5 years). Delayed ILR windows jump directly past the latest violating 12-month start date (`lastViolatingStartMs + 1 day`) to avoid redundant full-window re-scans.
- **Iterative Range Updates**: Updates leaf coverage and pulls ancestor node sums iteratively in $O(D + \log K)$ time via `updateRange(qstart, qend, val)`.
- **Single-Pass $O(K)$ Batch Build**: `build(intervals, val)` marks all coverage intervals on `leafCover` and computes the complete tree in a single bottom-up linear sweep without repeated tree descents.
- **Branchless Iterative Range Queries**: Non-recursive $O(\log K)$ bitwise range sum queries (`query(qstart, qend)`) traversing from leaves to root (`l >>= 1, r >>= 1`) with $O(1)$ fast-paths for single-leaf and full-tree root (`tree[1]`) queries.
- **Leaf Coverage Array**: An `Int32Array` (`leafCover` of size $\text{cap}$) tracks trip coverage count per day, ensuring leaf values in `tree` transition between `0` and `1` accurately when adding or deleting overlapping trips.

### 2. Centralized Date Utilities ([date.js](../src/utils/date.js))

- **`parseDateUTC(input)` / `formatDateUTC(dateObj)` / `normalizeDate(val)`**: Prevents timezone offset shifts by strictly converting inputs to UTC midnight Date objects and validating year, month ($1\text{--}12$), and day ($1\text{--}31$) bounds to prevent JS `Date` overflow/rollover.
- **`formatDisplayDate(dateStr, locale)`**: Formats dates using cached `Intl.DateTimeFormat` instances keyed by locale.
- **`calculateDays(startDateStr, endDateStr)`**: Full 24-hour day calculations excluding departure & return days.
- **`toValidUTCDateStr(val)` / `getStopMinDates(stops, { visaStartDate, ukArrivalDate })` / `hasInvalidStopDate(stops)` / `hasStopDateOrderError(stops)`**: Validates and normalizes strict 4-digit-year (`1000–9999`) `YYYY-MM-DD` dates in UTC, computes dynamic minimum date bounds for intermediate stops and return date pickers (leaving departure unconstrained and cascading from prior valid stops and `max(visaStartDate, ukArrivalDate)`), flags malformed filled stop dates, and validates non-decreasing chronological order across filled stops (allowing same-day stops/day-trips and skipping blank gaps).

### 3. IndexedDB Binary Blob Storage, Per-Profile Vault & GC ([dbService.js](../src/services/dbService.js), [fileStorageService.js](../src/services/fileStorageService.js), [vaultService.js](../src/services/vaultService.js))

- **Schema Version 2**: `dbService.js` manages DB upgrades from v1 → v2, creating the `app_state` store and the `files` object store (`keyPath: 'id'`).
- **Immutable Content-Addressed Blobs**: `fileStorageService.js` stores raw `ArrayBuffer` payloads under canonical `sha256_<64-hex>` IDs (`src/utils/hash.js` with Web Crypto and pure-JS FIPS 180-4 fallback). It provides `saveBlobIfAbsent`, key-only `hasBlob` / `getAllBlobKeys`, temporary Blob Object URLs, quota error propagation, and enforces a 10 MB per-file limit.
- **One-Time Migration & Transactional GC**: `vaultService.js` migrates legacy `file_...` blobs into per-profile `vaultFiles` arrays in `bno_tracker_documents_v1` inside one atomic `['app_state', 'files']` transaction (guarded by `bno_vault_migrated_v1`), and deletes unreferenced blobs via `gcUnreferencedBlobs` only when zero profiles reference them.
- **Pure Vault Helpers**: `src/utils/vault.js` and `src/constants/documents.js` centralize folder IDs, built-in checklist item IDs, MIME allowlist normalization, ZIP path traversal protection, case-insensitive unique filename resolution, and profile-scoped link sanitization.

### 4. ZIP & YAML Backup Services ([backupService.js](../src/services/backupService.js) & [zipService.js](../src/services/zipService.js))

- **ZIP Archiving & Delivery**: `zipService.js` packages `backup.yaml` (full application state), `files-manifest.yaml` (file metadata index), and binary document files inside a `files/<folderId>/<filename>` folder hierarchy. `shareOrDownloadZipBackup` delivers the generated ZIP via `navigator.share({ files: [file] })` when `navigator.canShare` reports support, and falls back to a direct `<a download>` on unsupported browsers or whenever sharing is cancelled (`AbortError`) or fails.
- **Flexible Import**: Auto-detects ZIP archives vs standalone YAML files, restoring absence logs, visa dates, qualifications, address history, and reconstructing document file blobs into IndexedDB.

### 5. Document & Qualification Store ([documents.js](../src/stores/documents.js))

Manages non-absence settlement requirements and document vault metadata:

- **Storage Key**: `bno_tracker_documents_v1`
- **Data Sections**: `lifeInUk`, `englishTest` (with dynamic B1/B2 requirement derived from `useAbsentsStore` ILR dates via `src/constants/english.js`), `nationalInsurance`, `residenceChecklist` (Years 1-5), `addressHistory`, `vaultFiles` (exposed as `uploadedFiles`), `folders`.
- **Address History & Sorting**: `sortAddresses` maintains chronological order by move-in date. `addAddress` returns the newly created record.
- **Per-Profile Metadata Hydration & Indexed Lookups**: Hydrates `uploadedFiles` strictly from the active profile's `vaultFiles` array in `bno_tracker_documents_v1` without reading the binary `files` store on startup, and maintains $O(1)$ reactive `Map` indexes (`filesByChecklistKey`, `filesByAddressId`) for checklist item and address lookups.

### 6. Multi-Profile Engine & Strict Schema Validation ([profileService.js](../src/services/profileService.js), [schemaValidationService.js](../src/services/schemaValidationService.js) & [profiles.js](../src/stores/profiles.js))

- **Multi-Profile Management**: `profileService.js` and `useProfilesStore` provide isolated tracking data for multiple family members, active profile switching, data swapping, duplication, renaming, and profile metadata persistence.
- **Companion Absence Sharing & Synchronization**:
  - `syncSharedAbsenceProfiles(record, targetProfileIds)`: Synchronizes absence records across selected profiles, enforcing that only target profiles with a configured `visaStartDate` and `record.startDate >= visaStartDate` (and `record.startDate >= ukArrivalDate` if set) receive the shared trip.
  - `syncUpdatedAbsenceAcrossProfiles(updatedRecord)`: Real-time two-way synchronization of edited trip details across all profiles sharing the same record ID.
  - `getProfilesSharingAbsence(absenceId)`: Queries other profiles sharing an absence ID in $O(1)$ via `sharedAbsenceProfilesMap` for avatar chip rendering in the expanded table view.
- **Strict Schema Enforcement**: `schemaValidationService.js` validates full application state YAML schemas and ZIP manifest files upon import to ensure integrity and reject corrupted backup data.

### 7. Search Engine Optimization (SEO) & Structured Data Engine ([seo.js](../src/utils/seo.js))

- **Dynamic Deployment URL Resolution (`getBaseUrl`)**:
  - Automatically resolves base URLs by prioritizing GitLab CI environment variables (`process.env.VITE_CI_PAGES_URL || process.env.CI_PAGES_URL`), falling back to `https://csniper.gitlab.io/bno-5plus1-tracker`.
- **Route Head Metadata & Structured Data (`getSeoMeta`)**:
  - Injected via `useHead()` across all primary routes (`/`, `/documents`, `/reference`, `/instruction`).
  - Pre-rendered into static HTML files by `vite-ssg`.
  - Injects canonical links, Open Graph tags (`og:title`, `og:image`, `og:url`), Twitter cards (`summary_large_image`), and Schema.org JSON-LD scripts (`WebApplication`, `BreadcrumbList`, `FAQPage`, `HowTo`).
- **Dynamic Build & Dev Generator (`vite.config.js`)**:
  - **`dynamic-seo-plugin`**: Serves on-the-fly dynamic `/sitemap.xml` and `/robots.txt` during local development (`npm run dev`) and writes `dist/sitemap.xml` and `dist/robots.txt` during production builds.
  - **`onFinished` Hook**: Populates `dist/sitemap.xml` and `dist/robots.txt` during static site generation (`vite-ssg build`) without requiring static XML files in `public/`.
