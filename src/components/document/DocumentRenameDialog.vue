<script>
export default {
  name: 'DocumentRenameDialog',

  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    name: {
      type: String,
      default: '',
    },
  },

  emits: ['update:modelValue', 'update:name', 'confirm'],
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
        <v-icon icon="mdi-pencil-outline" color="primary"></v-icon>
        {{ $t('document.rename_dialog_title') }}
      </v-card-title>
      <v-card-text class="px-0 py-2">
        <v-text-field
          :model-value="name"
          :label="$t('document.rename_label')"
          variant="outlined"
          density="compact"
          autofocus
          @update:model-value="$emit('update:name', $event)"
          @keyup.enter="$emit('confirm')"
        ></v-text-field>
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
