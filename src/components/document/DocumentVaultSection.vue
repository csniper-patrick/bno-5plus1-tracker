<script>
import { mapStores } from 'pinia'
import { useDocumentsStore } from '../../stores/documents'
import { useProfilesStore } from '../../stores/profiles'
import { formatDateOrDash } from '../../utils/date'
import {
  formatFileSize,
  createFileURL,
  ALLOWED_EXTENSIONS,
  MAX_FILE_SIZE,
} from '../../services/fileStorageService'
import { getVaultFileIcon, getVaultFileColor, getVaultFolderLabel } from '../../utils/vault'
import { getChecklistItemTitle } from '../../utils/document'
import { VAULT_ERROR_CODES } from '../../constants/documents'
import { DOWNLOAD_REVOKE_DELAY_MS } from '../../services/zipService'
import DocumentShareDialog from './DocumentShareDialog.vue'
import DocumentUploadDialog from './DocumentUploadDialog.vue'
import DocumentRenameDialog from './DocumentRenameDialog.vue'
import DocumentMoveDialog from './DocumentMoveDialog.vue'
import DocumentDeleteDialog from './DocumentDeleteDialog.vue'
import DocumentNotesDialog from './DocumentNotesDialog.vue'
import DocumentLinkDialog from './DocumentLinkDialog.vue'
import DocumentAttachedFilesDialog from './DocumentAttachedFilesDialog.vue'

export default {
  name: 'DocumentVaultSection',

  components: {
    DocumentShareDialog,
    DocumentUploadDialog,
    DocumentRenameDialog,
    DocumentMoveDialog,
    DocumentDeleteDialog,
    DocumentNotesDialog,
    DocumentLinkDialog,
    DocumentAttachedFilesDialog,
  },

  emits: ['show-snackbar'],

  data() {
    return {
      vaultActiveFolder: 'all',
      vaultSortBy: 'uploadedAt',
      vaultSortOrder: 'desc',
      vaultDragOver: false,

      // Upload dialog state
      uploadDialog: {
        show: false,
        files: [],
        folderId: 'other',
        linkedYear: null,
        linkedItemId: null,
        linkedAddressId: null,
        notes: '',
        uploading: false,
      },

      // Rename dialog state
      renameDialog: {
        show: false,
        fileId: null,
        name: '',
      },

      // Move dialog state
      moveDialog: {
        show: false,
        fileId: null,
        folderId: 'other',
      },

      // Delete file dialog state
      deleteFileDialog: {
        show: false,
        fileId: null,
        fileName: '',
        sharedCount: 0,
      },

      // Share file dialog state
      shareDialog: {
        show: false,
        file: null,
        selectedProfileIds: [],
      },

      // File notes dialog state
      fileNotesDialog: {
        show: false,
        fileId: null,
        notes: '',
      },

      // Link file dialog state
      linkDialog: {
        show: false,
        fileId: null,
        targetType: 'checklist',
        year: 1,
        itemId: null,
        addressId: null,
      },

      // Attached files viewer dialog state
      attachedFilesDialog: {
        show: false,
        year: null,
        itemId: null,
        addressId: null,
        itemTitle: '',
      },
    }
  },

  computed: {
    ...mapStores(useDocumentsStore, useProfilesStore),

    hasMultipleProfiles() {
      return this.profilesStore.profilesList.length > 1
    },

    otherProfiles() {
      return this.profilesStore.profilesList.filter(
        (p) => p.id !== this.profilesStore.activeProfileId,
      )
    },

    alreadySharedProfileIds() {
      if (!this.shareDialog.file) return []
      return this.profilesStore
        .getProfilesSharingDocument(this.shareDialog.file.id)
        .map((p) => p.id)
    },

    folders() {
      return this.documentsStore.folders
    },

    uploadedFiles() {
      return this.documentsStore.uploadedFiles
    },

    totalFileStorageBytes() {
      return this.documentsStore.totalFileStorageBytes
    },

    addressHistory() {
      return this.documentsStore.addressHistory
    },

    residenceChecklist() {
      return this.documentsStore.residenceChecklist
    },

    allowedFileExtensions() {
      return ALLOWED_EXTENSIONS.replace(/\s+/g, '')
    },

    maxFileSizeFormatted() {
      return formatFileSize(MAX_FILE_SIZE)
    },

    fileCountByFolder() {
      return this.documentsStore.fileCountByFolder
    },

    filteredFiles() {
      if (this.vaultActiveFolder === 'all') {
        return this.uploadedFiles
      }
      return this.uploadedFiles.filter((f) => f.folderId === this.vaultActiveFolder)
    },

    sortedFiles() {
      const files = [...this.filteredFiles]
      const field = this.vaultSortBy
      const isAsc = this.vaultSortOrder === 'asc'

      return files.sort((a, b) => {
        let valA = a[field]
        let valB = b[field]

        if (field === 'name') {
          valA = (valA || '').toLowerCase()
          valB = (valB || '').toLowerCase()
        } else if (field === 'size') {
          valA = valA || 0
          valB = valB || 0
        } else if (field === 'uploadedAt') {
          valA = valA || ''
          valB = valB || ''
        } else if (field === 'folder') {
          valA = this.getFolderLabel(a.folderId)
          valB = this.getFolderLabel(b.folderId)
        }

        if (valA < valB) return isAsc ? -1 : 1
        if (valA > valB) return isAsc ? 1 : -1
        return 0
      })
    },

    folderSelectOptions() {
      return this.folders.map((f) => ({
        title: this.$t(`document.folder_${f.id}`),
        value: f.id,
      }))
    },

    linkTargetTypeOptions() {
      return [
        { title: this.$t('document.link_type_checklist'), value: 'checklist' },
        { title: this.$t('document.link_type_address'), value: 'address' },
      ]
    },

    linkYearOptions() {
      return [1, 2, 3, 4, 5].map((y) => ({
        title: this.$t('document.year', { n: y }),
        value: y,
      }))
    },

    linkItemOptions() {
      const year = this.linkDialog.year
      const items = (this.residenceChecklist && this.residenceChecklist[year]) || []
      return items.map((item) => ({
        title: this.getItemTitle(item),
        value: item.id,
      }))
    },

    linkAddressOptions() {
      return this.addressHistory.map((addr) => ({
        title: `${addr.addressLine1}${addr.postcode ? ', ' + addr.postcode : ''}`,
        value: addr.id,
      }))
    },

    attachedFilesForDialog() {
      if (this.attachedFilesDialog.addressId) {
        return this.documentsStore.getFilesForAddress(this.attachedFilesDialog.addressId)
      }
      if (this.attachedFilesDialog.year && this.attachedFilesDialog.itemId) {
        return this.documentsStore.getFilesForItem(
          this.attachedFilesDialog.year,
          this.attachedFilesDialog.itemId,
        )
      }
      return []
    },
  },

  watch: {
    'profilesStore.activeProfileId'() {
      this.uploadDialog.show = false
      this.renameDialog.show = false
      this.moveDialog.show = false
      this.deleteFileDialog.show = false
      this.fileNotesDialog.show = false
      this.linkDialog.show = false
      this.attachedFilesDialog.show = false
      this.shareDialog.show = false
    },
  },

  methods: {
    sortByHeader(field) {
      if (this.vaultSortBy === field) {
        this.vaultSortOrder = this.vaultSortOrder === 'asc' ? 'desc' : 'asc'
      } else {
        this.vaultSortBy = field
        this.vaultSortOrder = 'asc'
      }
    },

    getFolderLabel(folderId) {
      return getVaultFolderLabel(folderId, (key) => this.$t(key))
    },

    getFileIcon(mimeType, fileName = '') {
      return getVaultFileIcon(mimeType, fileName)
    },

    getFileColor(mimeType, fileName = '') {
      return getVaultFileColor(mimeType, fileName)
    },

    formatSize(bytes) {
      return formatFileSize(bytes)
    },

    formatUploadDate(isoString) {
      return formatDateOrDash(isoString)
    },

    openUploadDialog(folderId, linkedYear, linkedItemId, linkedAddressId) {
      this.uploadDialog = {
        show: true,
        files: [],
        folderId: folderId || 'other',
        linkedYear: linkedYear || null,
        linkedItemId: linkedItemId || null,
        linkedAddressId: linkedAddressId || null,
        notes: '',
        uploading: false,
      }
    },

    handleVaultDrop(event) {
      event.preventDefault()
      this.vaultDragOver = false
      const files = event.dataTransfer?.files
      if (files && files.length > 0) {
        this.uploadDialog.files = Array.from(files)
        this.uploadDialog.folderId =
          this.vaultActiveFolder !== 'all' ? this.vaultActiveFolder : 'other'
        this.uploadDialog.linkedYear = null
        this.uploadDialog.linkedItemId = null
        this.uploadDialog.linkedAddressId = null
        this.uploadDialog.notes = ''
        this.uploadDialog.show = true
      }
    },

    async executeUpload() {
      if (this.uploadDialog.files.length === 0) return
      this.uploadDialog.uploading = true

      let successCount = 0
      const healedNames = []
      const errors = []

      for (const file of this.uploadDialog.files) {
        try {
          const res = await this.documentsStore.uploadFile(file, this.uploadDialog.folderId, {
            linkedYear: this.uploadDialog.linkedYear,
            linkedItemId: this.uploadDialog.linkedItemId,
            linkedAddressId: this.uploadDialog.linkedAddressId,
            notes: this.uploadDialog.notes,
          })
          successCount++
          if (res && res.healed) {
            healedNames.push(res.name || file.name)
          }
        } catch (e) {
          if (e.code === VAULT_ERROR_CODES.DUPLICATE_CONTENT) {
            errors.push(
              this.$t('document.upload_duplicate_content', {
                name: file.name,
                existingName: e.existingName,
              }),
            )
          } else if (e.code === VAULT_ERROR_CODES.DUPLICATE_FILENAME) {
            errors.push(
              this.$t('document.upload_duplicate_filename', {
                name: e.existingName || file.name,
              }),
            )
          } else if (e.code === VAULT_ERROR_CODES.INVALID_FILENAME) {
            errors.push(this.$t('document.upload_invalid_filename', { name: file.name }))
          } else if (e.code === VAULT_ERROR_CODES.FILE_EMPTY) {
            errors.push(this.$t('document.upload_empty_file', { name: file.name }))
          } else if (e.code === VAULT_ERROR_CODES.FILE_TOO_LARGE) {
            errors.push(this.$t('document.upload_too_large', { size: this.maxFileSizeFormatted }))
          } else if (e.code === VAULT_ERROR_CODES.QUOTA_EXCEEDED) {
            errors.push(this.$t('document.upload_quota_exceeded'))
          } else {
            errors.push(this.$t('document.upload_error', { error: e.message }))
          }
        }
      }

      this.uploadDialog.uploading = false
      this.uploadDialog.show = false

      const healedNotice =
        healedNames.length > 0
          ? healedNames.map((name) => this.$t('document.upload_healed', { name })).join(' ')
          : ''

      if (errors.length > 0 && successCount > 0) {
        const details = [healedNotice, ...errors].filter(Boolean).join(' ')
        this.$emit(
          'show-snackbar',
          this.$t('document.upload_partial_summary', {
            successCount,
            failedCount: errors.length,
            details,
          }),
          'warning',
        )
      } else if (errors.length > 0) {
        this.$emit('show-snackbar', errors.join(' '), 'error')
      } else if (successCount > 0) {
        if (healedNames.length > 0) {
          const baseMsg =
            successCount === 1
              ? healedNotice
              : `${this.$t('document.upload_success_multi', { count: successCount })} ${healedNotice}`
          this.$emit('show-snackbar', baseMsg, 'success')
        } else {
          const msg =
            successCount === 1
              ? this.$t('document.upload_success')
              : this.$t('document.upload_success_multi', { count: successCount })
          this.$emit('show-snackbar', msg, 'success')
        }
      }
    },

    async openFileInNewTab(fileMeta) {
      if (!fileMeta || !fileMeta.id) return
      const newTab = window.open('', '_blank')
      if (newTab) {
        newTab.opener = null
      }
      try {
        const fullRecord = await this.documentsStore.getFullFileRecord(fileMeta.id)
        if (fullRecord && fullRecord.data) {
          const url = createFileURL(fullRecord)
          if (newTab) {
            newTab.location.href = url
          } else {
            window.open(url, '_blank', 'noopener,noreferrer')
          }
          setTimeout(() => {
            URL.revokeObjectURL(url)
          }, 60000)
        } else {
          if (newTab) newTab.close()
          this.$emit(
            'show-snackbar',
            this.$t('document.file_blob_missing', { name: fileMeta.name }),
            'error',
          )
        }
      } catch (e) {
        if (newTab) newTab.close()
        console.error('Failed to open file in new tab:', e)
        this.$emit(
          'show-snackbar',
          this.$t('document.action_failed', { error: e.message }),
          'error',
        )
      }
    },

    async downloadFile(fileMeta) {
      try {
        const fullRecord = await this.documentsStore.getFullFileRecord(fileMeta.id)
        if (!fullRecord || !fullRecord.data) {
          this.$emit(
            'show-snackbar',
            this.$t('document.file_blob_missing', { name: fileMeta.name }),
            'error',
          )
          return
        }

        const url = createFileURL(fullRecord)
        const a = document.createElement('a')
        let appended = false
        try {
          a.href = url
          a.download = fileMeta.name
          document.body.appendChild(a)
          appended = true
          a.click()
        } finally {
          if (appended) {
            try {
              document.body.removeChild(a)
            } catch (cleanupErr) {
              console.warn('Failed to remove temporary download link:', cleanupErr)
            }
          }
          setTimeout(() => {
            URL.revokeObjectURL(url)
          }, DOWNLOAD_REVOKE_DELAY_MS)
        }
      } catch (e) {
        console.error('Download failed:', e)
        this.$emit(
          'show-snackbar',
          this.$t('document.action_failed', { error: e.message }),
          'error',
        )
      }
    },

    openRenameDialog(fileMeta) {
      this.renameDialog = {
        show: true,
        fileId: fileMeta.id,
        name: fileMeta.name,
      }
    },

    async executeRename() {
      if (!this.renameDialog.name.trim()) return
      try {
        await this.documentsStore.renameFile(
          this.renameDialog.fileId,
          this.renameDialog.name.trim(),
        )
        this.renameDialog.show = false
        this.$emit('show-snackbar', this.$t('document.file_renamed'), 'success')
      } catch (e) {
        this.$emit('show-snackbar', e.message, 'error')
      }
    },

    openMoveDialog(fileMeta) {
      this.moveDialog = {
        show: true,
        fileId: fileMeta.id,
        folderId: fileMeta.folderId,
      }
    },

    async executeMove() {
      try {
        await this.documentsStore.moveFile(this.moveDialog.fileId, this.moveDialog.folderId)
        this.moveDialog.show = false
        this.$emit(
          'show-snackbar',
          this.$t('document.file_moved', { folder: this.getFolderLabel(this.moveDialog.folderId) }),
          'success',
        )
      } catch (e) {
        this.$emit(
          'show-snackbar',
          this.$t('document.action_failed', { error: e.message }),
          'error',
        )
      }
    },

    openFileNotesDialog(fileMeta) {
      this.fileNotesDialog = {
        show: true,
        fileId: fileMeta.id,
        notes: fileMeta.notes || '',
      }
    },

    async saveFileNotes() {
      try {
        await this.documentsStore.updateFileNotes(
          this.fileNotesDialog.fileId,
          this.fileNotesDialog.notes,
        )
        this.fileNotesDialog.show = false
        this.$emit('show-snackbar', this.$t('document.file_notes_updated'), 'success')
      } catch (e) {
        this.$emit(
          'show-snackbar',
          this.$t('document.action_failed', { error: e.message }),
          'error',
        )
      }
    },

    openShareDialog(fileMeta) {
      this.shareDialog = {
        show: true,
        file: fileMeta,
        selectedProfileIds: [],
      }
    },

    async executeShareDocument() {
      if (!this.shareDialog.file || this.shareDialog.selectedProfileIds.length === 0) return
      const res = await this.profilesStore.shareDocumentToProfiles(
        this.shareDialog.file,
        this.shareDialog.selectedProfileIds,
      )
      if (res && res.success) {
        this.shareDialog.show = false
        const renamedCount = Array.isArray(res.renamedTargets) ? res.renamedTargets.length : 0
        const msg =
          renamedCount > 0
            ? this.$t('document.share_success_renamed', { count: res.addedCount, renamedCount })
            : this.$t('document.share_success', { count: res.addedCount })
        this.$emit('show-snackbar', msg, 'success')
      } else {
        this.$emit('show-snackbar', this.$t('document.share_failed'), 'error')
      }
    },

    openDeleteFileDialog(fileMeta) {
      this.deleteFileDialog = {
        show: true,
        fileId: fileMeta.id,
        fileName: fileMeta.name,
        sharedCount: this.profilesStore.getProfilesSharingDocument(fileMeta.id).length,
      }
    },

    async executeDeleteFile() {
      try {
        await this.documentsStore.deleteUploadedFile(this.deleteFileDialog.fileId)
        this.deleteFileDialog.show = false
        this.$emit('show-snackbar', this.$t('document.file_deleted'), 'warning')
      } catch (e) {
        this.$emit(
          'show-snackbar',
          this.$t('document.action_failed', { error: e.message }),
          'error',
        )
      }
    },

    openLinkDialog(fileMeta) {
      let targetType = 'checklist'
      let addressId = null
      if (fileMeta.linkedAddressId) {
        targetType = 'address'
        addressId = fileMeta.linkedAddressId
      }
      this.linkDialog = {
        show: true,
        fileId: fileMeta.id,
        targetType,
        year: fileMeta.linkedYear || 1,
        itemId: fileMeta.linkedItemId || null,
        addressId: addressId || (this.addressHistory[0] ? this.addressHistory[0].id : null),
      }
    },

    async executeLinkFile() {
      try {
        if (this.linkDialog.targetType === 'address') {
          if (!this.linkDialog.addressId) return
          await this.documentsStore.linkFileToAddress(
            this.linkDialog.fileId,
            this.linkDialog.addressId,
          )
          this.linkDialog.show = false
          this.$emit('show-snackbar', this.$t('document.file_linked_address'), 'success')
        } else {
          if (!this.linkDialog.itemId) return
          await this.documentsStore.linkFileToChecklist(
            this.linkDialog.fileId,
            this.linkDialog.year,
            this.linkDialog.itemId,
          )
          this.linkDialog.show = false
          this.$emit('show-snackbar', this.$t('document.file_linked'), 'success')
        }
      } catch (e) {
        this.$emit(
          'show-snackbar',
          this.$t('document.action_failed', { error: e.message }),
          'error',
        )
      }
    },

    async unlinkFile(fileId) {
      try {
        await this.documentsStore.unlinkFileFromChecklist(fileId)
        this.$emit('show-snackbar', this.$t('document.file_unlinked'), 'info')
      } catch (e) {
        this.$emit(
          'show-snackbar',
          this.$t('document.action_failed', { error: e.message }),
          'error',
        )
      }
    },

    openAttachFromAttachedDialog() {
      if (this.attachedFilesDialog.addressId) {
        const addressId = this.attachedFilesDialog.addressId
        this.attachedFilesDialog.show = false
        this.openAttachAddressFileDialog({ id: addressId })
      } else {
        const year = this.attachedFilesDialog.year
        const item = { id: this.attachedFilesDialog.itemId }
        this.attachedFilesDialog.show = false
        this.openAttachFileDialog(year, item)
      }
    },

    openAttachedFilesDialog(year, item) {
      this.attachedFilesDialog = {
        show: true,
        year,
        itemId: item.id,
        addressId: null,
        itemTitle: this.getItemTitle(item),
      }
    },

    openAttachedAddressFilesDialog(item) {
      const title = `${item.addressLine1}${item.postcode ? ', ' + item.postcode : ''}`
      this.attachedFilesDialog = {
        show: true,
        year: null,
        itemId: null,
        addressId: item.id,
        itemTitle: title,
      }
    },

    openAttachAddressFileDialog(item) {
      this.openUploadDialog('addresses', null, null, item.id)
    },

    openAttachFileDialog(year, item) {
      const folderId = `year_${year}`
      this.openUploadDialog(folderId, year, item.id)
    },

    getLinkedAddressLabel(addressId) {
      const addr = this.addressHistory.find((a) => a.id === addressId)
      if (!addr) return this.$t('document.linked_to_address')
      return `${addr.addressLine1}${addr.postcode ? ', ' + addr.postcode : ''}`
    },

    getItemTitle(item) {
      return getChecklistItemTitle(item, (key) => this.$t(key))
    },
  },
}
</script>

<template>
  <v-card
    elevation="2"
    class="pa-3 rounded-lg bg-surface"
    @dragover.prevent="vaultDragOver = true"
    @dragleave.prevent="vaultDragOver = false"
    @drop="handleVaultDrop"
  >
    <v-card-title class="px-0 pt-0 d-flex align-center flex-wrap ga-2">
      <div class="d-flex align-center">
        <v-icon icon="mdi-safe-square-outline" color="primary" class="mr-2"></v-icon>
        <span class="text-h5 font-weight-bold">{{ $t('document.vault_title') }}</span>
      </div>
    </v-card-title>

    <p class="text-body-2 text-medium-emphasis ma-0 mb-3">
      {{ $t('document.vault_desc') }}
    </p>

    <!-- Folder Tabs Toolbar -->
    <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-3">
      <v-chip-group v-model="vaultActiveFolder" mandatory column selected-class="text-primary">
        <v-chip value="all" variant="tonal" size="small" filter class="my-1">
          {{ $t('document.folder_all') }}
          <template v-if="uploadedFiles.length > 0">
            <span class="ml-1 text-caption">({{ uploadedFiles.length }})</span>
          </template>
        </v-chip>
        <v-chip
          v-for="folder in folders"
          :key="folder.id"
          :value="folder.id"
          :prepend-icon="folder.icon"
          variant="tonal"
          size="small"
          filter
          class="my-1"
        >
          <span class="text-truncate" style="max-width: 160px">{{
            $t(`document.folder_${folder.id}`)
          }}</span>
          <template v-if="fileCountByFolder[folder.id] > 0">
            <span class="ml-1 text-caption">({{ fileCountByFolder[folder.id] }})</span>
          </template>
        </v-chip>
      </v-chip-group>
    </div>

    <!-- Empty State -->
    <div
      v-if="filteredFiles.length === 0"
      class="vault-empty-state text-center py-8 border rounded-lg"
      :class="{ 'vault-drag-over': vaultDragOver }"
    >
      <v-icon
        icon="mdi-cloud-upload-outline"
        size="48"
        color="primary"
        class="mb-3"
        style="opacity: 0.5"
      ></v-icon>
      <div class="text-subtitle-1 font-weight-bold text-medium-emphasis">
        {{ $t('document.vault_empty_title') }}
      </div>
      <div class="text-caption text-medium-emphasis mb-3">
        {{ $t('document.vault_empty_desc') }}
      </div>
      <v-btn
        color="primary"
        variant="outlined"
        size="small"
        prepend-icon="mdi-upload"
        @click="openUploadDialog()"
      >
        {{ $t('document.upload_files') }}
      </v-btn>
    </div>

    <!-- File List Table with Frozen Header and Height Limit -->
    <v-table
      v-else
      density="comfortable"
      hover
      fixed-header
      height="420px"
      class="vault-table border rounded-lg"
      :class="{ 'vault-drag-over': vaultDragOver }"
    >
      <thead>
        <tr>
          <th class="text-left font-weight-bold" style="width: 40px; min-width: 40px"></th>
          <th
            class="text-left font-weight-bold cursor-pointer user-select-none text-no-wrap"
            style="min-width: 200px"
            @click="sortByHeader('name')"
          >
            <div class="d-flex align-center ga-1">
              <span>{{ $t('document.rename_label') }}</span>
              <v-icon
                v-if="vaultSortBy === 'name'"
                :icon="vaultSortOrder === 'asc' ? 'mdi-arrow-up' : 'mdi-arrow-down'"
                size="x-small"
                color="primary"
              ></v-icon>
            </div>
          </th>
          <th
            class="text-left font-weight-bold cursor-pointer user-select-none text-no-wrap"
            style="min-width: 150px"
            @click="sortByHeader('folder')"
          >
            <div class="d-flex align-center ga-1">
              <span>{{ $t('document.upload_folder') }}</span>
              <v-icon
                v-if="vaultSortBy === 'folder'"
                :icon="vaultSortOrder === 'asc' ? 'mdi-arrow-up' : 'mdi-arrow-down'"
                size="x-small"
                color="primary"
              ></v-icon>
            </div>
          </th>
          <th
            class="text-left font-weight-bold cursor-pointer user-select-none text-no-wrap"
            style="min-width: 130px"
            @click="sortByHeader('size')"
          >
            <div class="d-flex align-center ga-1">
              <span>{{ $t('document.storage_used') }}</span>
              <v-icon
                v-if="vaultSortBy === 'size'"
                :icon="vaultSortOrder === 'asc' ? 'mdi-arrow-up' : 'mdi-arrow-down'"
                size="x-small"
                color="primary"
              ></v-icon>
            </div>
          </th>
          <th
            class="text-left font-weight-bold cursor-pointer user-select-none text-no-wrap"
            style="min-width: 160px"
            @click="sortByHeader('uploadedAt')"
          >
            <div class="d-flex align-center ga-1">
              <span>{{ $t('document.upload_date') }}</span>
              <v-icon
                v-if="vaultSortBy === 'uploadedAt'"
                :icon="vaultSortOrder === 'asc' ? 'mdi-arrow-up' : 'mdi-arrow-down'"
                size="x-small"
                color="primary"
              ></v-icon>
            </div>
          </th>
          <th
            class="text-left font-weight-bold text-no-wrap"
            v-if="hasMultipleProfiles"
            style="min-width: 110px"
          >
            {{ $t('document.shared_with_col') }}
          </th>
          <th class="text-right font-weight-bold text-no-wrap" style="width: 50px; min-width: 50px">
            {{ $t('absence.table_actions') }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="file in sortedFiles" :key="file.id">
          <td>
            <v-icon
              :icon="getFileIcon(file.mimeType, file.name)"
              :color="getFileColor(file.mimeType, file.name)"
              size="small"
            ></v-icon>
          </td>
          <td>
            <div class="d-flex align-center ga-2 flex-wrap">
              <span
                class="font-weight-medium text-body-2 cursor-pointer vault-file-name"
                @click="openFileInNewTab(file)"
              >
                {{ file.name }}
              </span>
              <v-chip
                v-if="file.linkedItemId"
                size="x-small"
                variant="tonal"
                color="success"
                prepend-icon="mdi-link-variant"
              >
                {{ $t('document.file_link') }}
              </v-chip>
              <v-chip
                v-else-if="file.linkedAddressId"
                size="x-small"
                variant="tonal"
                color="info"
                prepend-icon="mdi-home-city-outline"
                :title="getLinkedAddressLabel(file.linkedAddressId)"
              >
                {{ $t('document.linked_to_address') }}
              </v-chip>
            </div>
            <div
              v-if="file.notes"
              class="text-caption text-medium-emphasis text-truncate"
              style="max-width: 300px"
            >
              {{ file.notes }}
            </div>
          </td>
          <td class="text-no-wrap">
            <v-chip
              size="x-small"
              variant="tonal"
              color="primary"
              :title="getFolderLabel(file.folderId)"
              :prepend-icon="
                folders.find((f) => f.id === file.folderId)?.icon || 'mdi-folder-outline'
              "
            >
              <span>{{ getFolderLabel(file.folderId) }}</span>
            </v-chip>
          </td>
          <td class="text-caption text-medium-emphasis text-no-wrap">
            {{ formatSize(file.size) }}
          </td>
          <td class="text-caption text-medium-emphasis text-no-wrap">
            {{ formatUploadDate(file.uploadedAt) }}
          </td>
          <td v-if="hasMultipleProfiles" class="text-no-wrap">
            <div class="d-flex align-center flex-wrap ga-1">
              <v-avatar
                v-for="p in profilesStore.getProfilesSharingDocument(file.id)"
                :key="p.id"
                size="22"
                :color="p.avatarColor || 'primary'"
                class="text-white font-weight-bold"
                style="font-size: 10px"
                :title="p.name"
              >
                {{ (p.name || 'P').charAt(0).toUpperCase() }}
              </v-avatar>
            </div>
          </td>
          <td class="text-right text-no-wrap">
            <v-menu location="bottom end">
              <template #activator="{ props }">
                <v-btn
                  icon="mdi-dots-vertical"
                  variant="text"
                  size="small"
                  :title="$t('document.file_actions_menu')"
                  :aria-label="$t('document.file_actions_menu')"
                  v-bind="props"
                ></v-btn>
              </template>
              <v-list density="compact" class="rounded-lg elevation-4">
                <v-list-item
                  prepend-icon="mdi-open-in-new"
                  :title="$t('document.open_new_tab')"
                  @click="openFileInNewTab(file)"
                ></v-list-item>
                <v-list-item
                  prepend-icon="mdi-download"
                  :title="$t('document.file_download')"
                  @click="downloadFile(file)"
                ></v-list-item>
                <v-divider></v-divider>
                <v-list-item
                  prepend-icon="mdi-pencil-outline"
                  :title="$t('document.file_rename')"
                  @click="openRenameDialog(file)"
                ></v-list-item>
                <v-list-item
                  prepend-icon="mdi-folder-move-outline"
                  :title="$t('document.file_move')"
                  @click="openMoveDialog(file)"
                ></v-list-item>
                <v-list-item
                  prepend-icon="mdi-note-edit-outline"
                  :title="$t('document.file_add_notes')"
                  @click="openFileNotesDialog(file)"
                ></v-list-item>
                <v-list-item
                  v-if="hasMultipleProfiles"
                  prepend-icon="mdi-share-variant-outline"
                  :title="$t('document.file_share')"
                  @click="openShareDialog(file)"
                ></v-list-item>
                <v-list-item
                  prepend-icon="mdi-link-variant"
                  :title="$t('document.file_link')"
                  @click="openLinkDialog(file)"
                ></v-list-item>
                <v-list-item
                  v-if="file.linkedItemId || file.linkedAddressId"
                  prepend-icon="mdi-link-variant-off"
                  :title="$t('document.file_unlink')"
                  @click="unlinkFile(file.id)"
                ></v-list-item>
                <v-divider></v-divider>
                <v-list-item
                  prepend-icon="mdi-delete-outline"
                  :title="$t('document.file_delete')"
                  @click="openDeleteFileDialog(file)"
                  base-color="error"
                ></v-list-item>
              </v-list>
            </v-menu>
          </td>
        </tr>
      </tbody>
    </v-table>

    <!-- Document Vault Actions Footer -->
    <div class="d-flex align-center justify-space-between mt-3 flex-wrap ga-2">
      <v-chip
        v-if="uploadedFiles.length > 0"
        size="small"
        variant="tonal"
        color="primary"
        class="font-weight-bold"
      >
        {{ $t('document.files_count', { count: uploadedFiles.length }, uploadedFiles.length) }} ·
        {{ formatSize(totalFileStorageBytes) }}
      </v-chip>
      <v-spacer v-else></v-spacer>
      <v-btn color="primary" prepend-icon="mdi-upload" size="small" @click="openUploadDialog()">
        {{ $t('document.upload_files') }}
      </v-btn>
    </div>

    <!-- Upload Dialog -->
    <DocumentUploadDialog
      v-model="uploadDialog.show"
      v-model:files="uploadDialog.files"
      v-model:folder-id="uploadDialog.folderId"
      v-model:notes="uploadDialog.notes"
      :uploading="uploadDialog.uploading"
      :folder-select-options="folderSelectOptions"
      :allowed-file-extensions="allowedFileExtensions"
      :max-file-size-formatted="maxFileSizeFormatted"
      @upload="executeUpload"
    />

    <!-- Rename Dialog -->
    <DocumentRenameDialog
      v-model="renameDialog.show"
      v-model:name="renameDialog.name"
      @confirm="executeRename"
    />

    <!-- Move to Folder Dialog -->
    <DocumentMoveDialog
      v-model="moveDialog.show"
      v-model:folder-id="moveDialog.folderId"
      :folder-select-options="folderSelectOptions"
      @confirm="executeMove"
    />

    <!-- Delete File Confirmation Dialog -->
    <DocumentDeleteDialog
      v-model="deleteFileDialog.show"
      :file-name="deleteFileDialog.fileName"
      :shared-count="deleteFileDialog.sharedCount"
      :active-profile-name="profilesStore.activeProfile.name"
      @confirm="executeDeleteFile"
    />

    <!-- File Notes Dialog -->
    <DocumentNotesDialog
      v-model="fileNotesDialog.show"
      v-model:notes="fileNotesDialog.notes"
      @confirm="saveFileNotes"
    />

    <!-- Link Document Dialog -->
    <DocumentLinkDialog
      v-model="linkDialog.show"
      v-model:target-type="linkDialog.targetType"
      v-model:year="linkDialog.year"
      v-model:item-id="linkDialog.itemId"
      v-model:address-id="linkDialog.addressId"
      :target-type-options="linkTargetTypeOptions"
      :year-options="linkYearOptions"
      :item-options="linkItemOptions"
      :address-options="linkAddressOptions"
      @confirm="executeLinkFile"
    />

    <!-- Attached Files Viewer Dialog -->
    <DocumentAttachedFilesDialog
      v-model="attachedFilesDialog.show"
      :item-title="attachedFilesDialog.itemTitle"
      :files="attachedFilesForDialog"
      @open-file="openFileInNewTab"
      @download-file="downloadFile"
      @unlink-file="unlinkFile"
      @attach-file="openAttachFromAttachedDialog"
    />

    <!-- One-Way Share Document Dialog -->
    <DocumentShareDialog
      v-model="shareDialog.show"
      :file="shareDialog.file"
      :other-profiles="otherProfiles"
      :already-shared-profile-ids="alreadySharedProfileIds"
      v-model:selected-profile-ids="shareDialog.selectedProfileIds"
      @share="executeShareDocument"
    />
  </v-card>
</template>

<style scoped>
.vault-drag-over {
  outline: 2px dashed rgb(var(--v-theme-primary));
  outline-offset: -4px;
}
.vault-file-name:hover {
  text-decoration: underline;
  color: rgb(var(--v-theme-primary));
}
.cursor-pointer {
  cursor: pointer;
}
.user-select-none {
  user-select: none;
}
</style>
