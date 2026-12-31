<script>
import { formatFileSize } from '../../services/fileStorageService'
import { getVaultFileIcon } from '../../utils/vault'

export default {
  name: 'DocumentUploadDialog',

  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    files: {
      type: Array,
      default: () => [],
    },
    folderId: {
      type: String,
      default: 'other',
    },
    notes: {
      type: String,
      default: '',
    },
    uploading: {
      type: Boolean,
      default: false,
    },
    folderSelectOptions: {
      type: Array,
      default: () => [],
    },
    allowedFileExtensions: {
      type: String,
      default: '',
    },
    maxFileSizeFormatted: {
      type: String,
      default: '',
    },
  },

  emits: ['update:modelValue', 'update:files', 'update:folderId', 'update:notes', 'upload'],

  methods: {
    getFileIcon(mimeType, fileName = '') {
      return getVaultFileIcon(mimeType, fileName)
    },

    formatSize(bytes) {
      return formatFileSize(bytes)
    },

    handleFileSelect(eventOrFiles) {
      let selected
      if (eventOrFiles instanceof Event) {
        selected = eventOrFiles.target.files
      } else if (eventOrFiles instanceof FileList) {
        selected = eventOrFiles
      } else if (Array.isArray(eventOrFiles)) {
        selected = eventOrFiles
      } else {
        return
      }
      this.$emit('update:files', Array.from(selected))
      if (eventOrFiles instanceof Event && eventOrFiles.target) {
        eventOrFiles.target.value = ''
      }
    },

    removeFile(idx) {
      const next = this.files.slice()
      next.splice(idx, 1)
      this.$emit('update:files', next)
    },
  },
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    max-width="550px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <v-card elevation="2" class="rounded-lg pa-3" color="surface">
      <v-card-title class="px-0 pt-0 font-weight-bold text-h6 d-flex align-center ga-2">
        <v-icon icon="mdi-upload" color="primary"></v-icon>
        {{ $t('document.upload_dialog_title') }}
      </v-card-title>
      <v-card-text class="px-0 py-2">
        <!-- Drop Zone -->
        <div
          class="upload-drop-zone border-dashed rounded-lg pa-6 text-center mb-4"
          :class="{ 'upload-drop-active': files.length > 0 }"
          @click="$refs.fileInput?.click()"
          @dragover.prevent
          @drop.prevent="(e) => handleFileSelect(e.dataTransfer.files)"
        >
          <input
            ref="fileInput"
            type="file"
            :accept="allowedFileExtensions"
            multiple
            style="display: none"
            @change="handleFileSelect($event)"
          />
          <v-icon
            icon="mdi-cloud-upload-outline"
            size="40"
            color="primary"
            class="mb-2"
            style="opacity: 0.6"
          ></v-icon>
          <div class="text-body-2 font-weight-medium">{{ $t('document.upload_drop_hint') }}</div>
          <div class="text-caption text-medium-emphasis mt-1">
            {{ $t('document.upload_type_hint') }} ·
            {{ $t('document.upload_size_limit', { size: maxFileSizeFormatted }) }}
          </div>
        </div>

        <!-- Selected Files Preview -->
        <div v-if="files.length > 0" class="mb-4">
          <v-chip
            v-for="(file, idx) in files"
            :key="idx"
            size="small"
            variant="tonal"
            color="primary"
            closable
            class="ma-1"
            :prepend-icon="getFileIcon(file.type, file.name)"
            @click:close="removeFile(idx)"
          >
            {{ file.name }} ({{ formatSize(file.size) }})
          </v-chip>
        </div>

        <!-- Folder Select -->
        <v-select
          :model-value="folderId"
          :items="folderSelectOptions"
          :label="$t('document.upload_folder')"
          variant="outlined"
          density="compact"
          class="mb-3"
          @update:model-value="$emit('update:folderId', $event)"
        ></v-select>

        <!-- Notes -->
        <v-textarea
          :model-value="notes"
          :label="$t('document.upload_notes')"
          variant="outlined"
          density="compact"
          rows="2"
          hide-details
          @update:model-value="$emit('update:notes', $event)"
        ></v-textarea>
      </v-card-text>
      <v-card-actions class="px-0 pb-0 justify-end ga-2">
        <v-btn variant="text" @click="$emit('update:modelValue', false)">{{
          $t('absence.cancel')
        }}</v-btn>
        <v-btn
          color="primary"
          variant="flat"
          :loading="uploading"
          :disabled="files.length === 0"
          prepend-icon="mdi-upload"
          @click="$emit('upload')"
        >
          {{ $t('document.upload_files') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.upload-drop-zone {
  border: 2px dashed rgba(var(--v-theme-primary), 0.4);
  cursor: pointer;
  transition: all 0.2s ease-in-out;
  background: rgba(var(--v-theme-primary), 0.02);
}
.upload-drop-zone:hover {
  border-color: rgba(var(--v-theme-primary), 0.8);
  background: rgba(var(--v-theme-primary), 0.05);
}
.upload-drop-active {
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
}
</style>
