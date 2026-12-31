<script>
export default {
  name: 'DocumentNotesDialog',

  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    notes: {
      type: String,
      default: '',
    },
  },

  emits: ['update:modelValue', 'update:notes', 'confirm'],
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    max-width="500px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <v-card elevation="2" class="rounded-lg pa-3" color="surface">
      <v-card-title class="px-0 pt-0 font-weight-bold text-h6 d-flex align-center ga-2">
        <v-icon icon="mdi-note-edit-outline" color="primary"></v-icon>
        {{ $t('document.file_notes_dialog_title') }}
      </v-card-title>
      <v-card-text class="px-0 py-2">
        <v-textarea
          :model-value="notes"
          :label="$t('document.notes')"
          variant="outlined"
          rows="4"
          @update:model-value="$emit('update:notes', $event)"
        ></v-textarea>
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
