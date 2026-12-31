<script>
export default {
  name: 'DocumentDeleteDialog',

  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    fileName: {
      type: String,
      default: '',
    },
    sharedCount: {
      type: Number,
      default: 0,
    },
    activeProfileName: {
      type: String,
      default: '',
    },
  },

  emits: ['update:modelValue', 'confirm'],
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    max-width="400px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <v-card elevation="2" class="rounded-lg pa-3" color="surface">
      <v-card-title class="px-0 pt-0 font-weight-bold text-h6 text-error d-flex align-center ga-2">
        <v-icon icon="mdi-delete-outline" color="error"></v-icon>
        {{ $t('document.delete_file_title') }}
      </v-card-title>
      <v-card-text class="px-0 py-2">
        <template v-if="sharedCount > 0">
          {{
            $t('document.delete_file_body_shared', {
              name: fileName,
              profile: activeProfileName,
              count: sharedCount,
            })
          }}
        </template>
        <template v-else>
          {{
            $t('document.delete_file_body_permanent', {
              name: fileName,
            })
          }}
        </template>
      </v-card-text>
      <v-card-actions class="px-0 pb-0 justify-end ga-2">
        <v-btn variant="text" @click="$emit('update:modelValue', false)">{{
          $t('absence.cancel')
        }}</v-btn>
        <v-btn color="error" variant="flat" @click="$emit('confirm')">{{
          $t('absence.delete_confirm')
        }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
