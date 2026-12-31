<script>
import { formatDateOrDash } from '../../utils/date'
import { formatFileSize } from '../../services/fileStorageService'
import { getVaultFileIcon } from '../../utils/vault'

export default {
  name: 'DocumentAttachedFilesDialog',

  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    itemTitle: {
      type: String,
      default: '',
    },
    files: {
      type: Array,
      default: () => [],
    },
  },

  emits: ['update:modelValue', 'open-file', 'download-file', 'unlink-file', 'attach-file'],

  methods: {
    getFileIcon(mimeType, fileName = '') {
      return getVaultFileIcon(mimeType, fileName)
    },

    formatSize(bytes) {
      return formatFileSize(bytes)
    },

    formatUploadDate(isoString) {
      return formatDateOrDash(isoString)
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
        <v-icon icon="mdi-paperclip" color="primary"></v-icon>
        {{ itemTitle }}
      </v-card-title>
      <v-card-text class="px-0 py-2">
        <div v-if="files.length === 0" class="text-center py-4 text-medium-emphasis">
          <v-icon icon="mdi-paperclip-off" size="large" class="mb-2"></v-icon>
          <div class="text-subtitle-2">{{ $t('document.vault_empty_title') }}</div>
        </div>
        <v-list v-else density="compact" class="border rounded-lg">
          <v-list-item
            v-for="file in files"
            :key="file.id"
            :prepend-icon="getFileIcon(file.mimeType, file.name)"
            :subtitle="formatSize(file.size) + ' · ' + formatUploadDate(file.uploadedAt)"
          >
            <v-list-item-title
              class="font-weight-medium cursor-pointer vault-file-name"
              @click="$emit('open-file', file)"
            >
              {{ file.name }}
            </v-list-item-title>
            <template #append>
              <v-btn
                icon="mdi-open-in-new"
                variant="text"
                size="x-small"
                :title="$t('document.open_new_tab')"
                @click="$emit('open-file', file)"
              ></v-btn>
              <v-btn
                icon="mdi-download"
                variant="text"
                size="x-small"
                @click="$emit('download-file', file)"
              ></v-btn>
              <v-btn
                icon="mdi-link-variant-off"
                variant="text"
                size="x-small"
                color="error"
                :title="$t('document.file_unlink')"
                @click="$emit('unlink-file', file.id)"
              ></v-btn>
            </template>
          </v-list-item>
        </v-list>

        <div class="d-flex justify-end mt-3">
          <v-btn
            color="primary"
            variant="outlined"
            size="small"
            prepend-icon="mdi-paperclip"
            @click="$emit('attach-file')"
          >
            {{ $t('document.attach_file') }}
          </v-btn>
        </div>
      </v-card-text>
      <v-card-actions class="px-0 pb-0 justify-end ga-2">
        <v-btn variant="text" @click="$emit('update:modelValue', false)">{{
          $t('app.close')
        }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.vault-file-name:hover {
  text-decoration: underline;
  color: rgb(var(--v-theme-primary));
}
.cursor-pointer {
  cursor: pointer;
}
</style>
