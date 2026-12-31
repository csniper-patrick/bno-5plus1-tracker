<script>
export default {
  name: 'DocumentMoveDialog',

  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    folderId: {
      type: String,
      default: 'other',
    },
    folderSelectOptions: {
      type: Array,
      default: () => [],
    },
  },

  emits: ['update:modelValue', 'update:folderId', 'confirm'],
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    max-width="400px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <v-card elevation="2" class="rounded-lg pa-3" color="surface">
      <v-card-title class="px-0 pt-0 font-weight-bold text-h6 d-flex align-center ga-2">
        <v-icon icon="mdi-folder-move-outline" color="primary"></v-icon>
        {{ $t('document.move_dialog_title') }}
      </v-card-title>
      <v-card-text class="px-0 py-2">
        <v-select
          :model-value="folderId"
          :items="folderSelectOptions"
          :label="$t('document.move_label')"
          variant="outlined"
          density="compact"
          @update:model-value="$emit('update:folderId', $event)"
        ></v-select>
      </v-card-text>
      <v-card-actions class="px-0 pb-0 justify-end ga-2">
        <v-btn variant="text" @click="$emit('update:modelValue', false)">{{
          $t('absence.cancel')
        }}</v-btn>
        <v-btn color="primary" variant="flat" @click="$emit('confirm')">{{
          $t('document.save')
        }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
