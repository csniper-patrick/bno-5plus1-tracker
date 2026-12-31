<script>
export default {
  name: 'DocumentLinkDialog',

  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    targetType: {
      type: String,
      default: 'checklist',
    },
    year: {
      type: Number,
      default: 1,
    },
    itemId: {
      type: [String, null],
      default: null,
    },
    addressId: {
      type: [String, null],
      default: null,
    },
    targetTypeOptions: {
      type: Array,
      default: () => [],
    },
    yearOptions: {
      type: Array,
      default: () => [],
    },
    itemOptions: {
      type: Array,
      default: () => [],
    },
    addressOptions: {
      type: Array,
      default: () => [],
    },
  },

  emits: [
    'update:modelValue',
    'update:targetType',
    'update:year',
    'update:itemId',
    'update:addressId',
    'confirm',
  ],

  methods: {
    onYearChange(newYear) {
      this.$emit('update:year', newYear)
      this.$emit('update:itemId', null)
    },
  },
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    max-width="450px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <v-card elevation="2" class="rounded-lg pa-3" color="surface">
      <v-card-title class="px-0 pt-0 font-weight-bold text-h6 d-flex align-center ga-2">
        <v-icon icon="mdi-link-variant" color="primary"></v-icon>
        {{ $t('document.link_dialog_title') }}
      </v-card-title>
      <v-card-text class="px-0 py-2">
        <v-select
          :model-value="targetType"
          :items="targetTypeOptions"
          :label="$t('document.link_type_label')"
          variant="outlined"
          density="compact"
          class="mb-3"
          @update:model-value="$emit('update:targetType', $event)"
        ></v-select>

        <template v-if="targetType === 'checklist'">
          <v-select
            :model-value="year"
            :items="yearOptions"
            :label="$t('document.link_year_label')"
            variant="outlined"
            density="compact"
            class="mb-3"
            @update:model-value="onYearChange"
          ></v-select>
          <v-select
            :model-value="itemId"
            :items="itemOptions"
            :label="$t('document.link_item_label')"
            variant="outlined"
            density="compact"
            @update:model-value="$emit('update:itemId', $event)"
          ></v-select>
        </template>

        <template v-else-if="targetType === 'address'">
          <v-select
            :model-value="addressId"
            :items="addressOptions"
            :label="$t('document.link_address_label')"
            variant="outlined"
            density="compact"
            :no-data-text="$t('document.no_addresses_title')"
            @update:model-value="$emit('update:addressId', $event)"
          ></v-select>
        </template>
      </v-card-text>
      <v-card-actions class="px-0 pb-0 justify-end ga-2">
        <v-btn variant="text" @click="$emit('update:modelValue', false)">{{
          $t('absence.cancel')
        }}</v-btn>
        <v-btn
          color="primary"
          variant="flat"
          :disabled="targetType === 'checklist' ? !itemId : !addressId"
          @click="$emit('confirm')"
          >{{ $t('document.save') }}</v-btn
        >
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
