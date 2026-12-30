<script>
import { formatFileSize } from '../../services/fileStorageService'
import { getVaultFileIcon, getVaultFileColor, getVaultFolderLabel } from '../../utils/vault'

export default {
  name: 'DocumentShareDialog',

  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    file: {
      type: Object,
      default: null,
    },
    otherProfiles: {
      type: Array,
      default: () => [],
    },
    alreadySharedProfileIds: {
      type: Array,
      default: () => [],
    },
    selectedProfileIds: {
      type: Array,
      default: () => [],
    },
  },

  emits: ['update:modelValue', 'update:selectedProfileIds', 'share'],

  computed: {
    localShow: {
      get() {
        return this.modelValue
      },
      set(val) {
        this.$emit('update:modelValue', val)
      },
    },

    unsharedProfiles() {
      if (!Array.isArray(this.otherProfiles)) return []
      return this.otherProfiles.filter((p) => !this.isAlreadyShared(p.id))
    },

    allUnsharedSelected() {
      return (
        this.unsharedProfiles.length > 0 &&
        this.unsharedProfiles.every((p) => this.selectedProfileIds.includes(p.id))
      )
    },
  },

  methods: {
    isAlreadyShared(profileId) {
      return (
        Array.isArray(this.alreadySharedProfileIds) &&
        this.alreadySharedProfileIds.includes(profileId)
      )
    },

    isSelected(profileId) {
      return this.isAlreadyShared(profileId) || this.selectedProfileIds.includes(profileId)
    },

    handleToggleSelectAll() {
      if (this.allUnsharedSelected) {
        this.$emit('update:selectedProfileIds', [])
      } else {
        this.$emit(
          'update:selectedProfileIds',
          this.unsharedProfiles.map((p) => p.id),
        )
      }
    },

    handleToggleProfile(profileId) {
      if (this.isAlreadyShared(profileId)) return
      const next = this.selectedProfileIds.includes(profileId)
        ? this.selectedProfileIds.filter((id) => id !== profileId)
        : [...this.selectedProfileIds, profileId]
      this.$emit('update:selectedProfileIds', next)
    },

    getFileIcon(mimeType, fileName = '') {
      return getVaultFileIcon(mimeType, fileName)
    },

    getFileColor(mimeType, fileName = '') {
      return getVaultFileColor(mimeType, fileName)
    },

    getFolderLabel(folderId) {
      return getVaultFolderLabel(folderId, (key) => this.$t(key))
    },

    formatSize(bytes) {
      return formatFileSize(bytes || 0)
    },
  },
}
</script>

<template>
  <!-- One-Way Share Document to Other Profiles Dialog -->
  <v-dialog v-model="localShow" max-width="500px">
    <v-card elevation="2" class="rounded-lg pa-3" color="surface">
      <v-card-title class="px-0 pt-0 font-weight-bold text-h6 d-flex align-center ga-2">
        <v-icon icon="mdi-share-variant-outline" color="primary"></v-icon>
        <span>{{ $t('document.share_dialog_title') }}</span>
      </v-card-title>

      <v-card-text class="px-0 py-2">
        <!-- File Summary Preview Card -->
        <v-card v-if="file" variant="tonal" color="primary" class="pa-3 rounded-lg mb-3">
          <div class="d-flex align-center ga-2">
            <v-icon
              :icon="getFileIcon(file.mimeType, file.name)"
              :color="getFileColor(file.mimeType, file.name)"
              size="large"
              class="flex-shrink-0"
            ></v-icon>
            <div class="flex-grow-1 min-w-0">
              <div class="text-body-2 font-weight-bold text-truncate">
                {{ file.name }}
              </div>
              <div class="text-caption text-medium-emphasis d-flex align-center flex-wrap ga-2">
                <span v-if="file.folderId">{{ getFolderLabel(file.folderId) }}</span>
                <span>{{ formatSize(file.size) }}</span>
              </div>
            </div>
          </div>
        </v-card>

        <p class="text-caption text-medium-emphasis mb-2">
          {{ $t('document.share_dialog_desc') }}
        </p>

        <!-- Select All / Clear Button (when > 1 unshared target profiles) -->
        <div v-if="unsharedProfiles.length > 1" class="d-flex justify-end mb-2">
          <v-btn
            variant="text"
            density="compact"
            size="x-small"
            color="primary"
            class="font-weight-bold text-none"
            @click="handleToggleSelectAll"
          >
            {{
              allUnsharedSelected ? $t('document.share_clear_all') : $t('document.share_select_all')
            }}
          </v-btn>
        </div>

        <!-- List of Other Profiles -->
        <v-list class="pa-0 bg-transparent">
          <v-card
            v-for="profile in otherProfiles"
            :key="profile.id"
            :variant="
              !isAlreadyShared(profile.id) && selectedProfileIds.includes(profile.id)
                ? 'tonal'
                : 'outlined'
            "
            :color="
              !isAlreadyShared(profile.id) && selectedProfileIds.includes(profile.id)
                ? 'primary'
                : undefined
            "
            class="mb-2 pa-2 rounded-lg"
            :class="{
              'cursor-pointer': !isAlreadyShared(profile.id),
              'cursor-not-allowed bg-surface-variant': isAlreadyShared(profile.id),
              'border border-primary':
                !isAlreadyShared(profile.id) && selectedProfileIds.includes(profile.id),
            }"
            :ripple="!isAlreadyShared(profile.id)"
            @click="handleToggleProfile(profile.id)"
          >
            <div class="d-flex align-center">
              <v-checkbox-btn
                :model-value="isSelected(profile.id)"
                :disabled="isAlreadyShared(profile.id)"
                density="compact"
                color="primary"
                class="mr-2"
                @click.stop="handleToggleProfile(profile.id)"
              ></v-checkbox-btn>

              <v-avatar
                size="32"
                :color="profile.avatarColor || 'primary'"
                class="text-white font-weight-bold mr-3 flex-shrink-0"
              >
                {{ (profile.name || 'P').charAt(0).toUpperCase() }}
              </v-avatar>

              <div class="flex-grow-1 min-w-0 d-flex align-center justify-space-between ga-2">
                <div class="font-weight-bold text-subtitle-2 text-truncate">
                  {{ profile.name }}
                </div>
                <v-chip
                  v-if="isAlreadyShared(profile.id)"
                  size="x-small"
                  color="success"
                  variant="tonal"
                  class="flex-shrink-0 font-weight-bold rounded-lg"
                >
                  {{ $t('document.share_already_in_profile') }}
                </v-chip>
              </div>
            </div>
          </v-card>
        </v-list>
      </v-card-text>

      <v-card-actions class="px-0 pb-0 justify-end ga-2">
        <v-btn variant="text" @click="localShow = false">
          {{ $t('absence.cancel') }}
        </v-btn>
        <v-btn
          color="primary"
          variant="flat"
          prepend-icon="mdi-share-variant-outline"
          :disabled="selectedProfileIds.length === 0"
          @click="$emit('share')"
        >
          {{ $t('document.share_action') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.cursor-pointer {
  cursor: pointer;
}
.cursor-not-allowed {
  cursor: not-allowed;
}
</style>
