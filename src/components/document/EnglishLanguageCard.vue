<script>
import {
  B2_EFFECTIVE_DATE,
  LEVEL_SENSITIVE_ENGLISH_TYPES,
  SELT_PROVIDER_CATALOG,
  getEnglishDisplayStatus,
  getSeltTestOptions,
} from '../../constants/english'
import { formatDisplayDate } from '../../utils/date'

export default {
  name: 'EnglishLanguageCard',

  props: {
    englishForm: {
      type: Object,
      required: true,
    },
    requirementInfo: {
      type: Object,
      default: () => ({
        requiredLevel: 'B1',
        referenceDate: '',
        source: 'default',
        isTransitionWindow: false,
        effectiveDate: B2_EFFECTIVE_DATE,
      }),
    },
    isLevelMismatch: {
      type: Boolean,
      default: false,
    },
  },

  emits: ['save'],

  data() {
    return {
      localTestDate: '',
      localReferenceNo: '',
      localNotes: '',
    }
  },

  watch: {
    englishForm: {
      deep: true,
      immediate: true,
      handler(val) {
        this.localTestDate = (val && val.testDate) || ''
        this.localReferenceNo = (val && val.referenceNo) || ''
        this.localNotes = (val && val.notes) || ''
      },
    },
  },

  computed: {
    requiredLevel() {
      return (this.requirementInfo && this.requirementInfo.requiredLevel) || 'B1'
    },

    isSelt() {
      return this.englishForm.type === 'selt'
    },

    showLevelSelector() {
      return LEVEL_SENSITIVE_ENGLISH_TYPES.includes(this.englishForm.type)
    },

    displayLocale() {
      return this.$i18n && this.$i18n.locale === 'zh-HK' ? 'zh-HK' : 'en-GB'
    },

    formattedReferenceDate() {
      return this.requirementInfo?.referenceDate
        ? formatDisplayDate(this.requirementInfo.referenceDate, this.displayLocale)
        : ''
    },

    formattedCutoffDate() {
      return formatDisplayDate(
        this.requirementInfo?.effectiveDate || B2_EFFECTIVE_DATE,
        this.displayLocale,
      )
    },

    pathwayItems() {
      return [
        { title: this.$t('document.type_selt'), value: 'selt' },
        { title: this.$t('document.type_uk_degree'), value: 'uk_degree' },
        { title: this.$t('document.type_enic'), value: 'enic_statement' },
        { title: this.$t('document.type_uk_school'), value: 'uk_school' },
        { title: this.$t('document.type_previous_visa'), value: 'previous_visa' },
        { title: this.$t('document.type_exempt'), value: 'exempt' },
      ]
    },

    levelItems() {
      return [
        { title: this.$t('document.level_b1'), value: 'B1' },
        { title: this.$t('document.level_b2'), value: 'B2' },
      ]
    },

    providerItems() {
      const items = SELT_PROVIDER_CATALOG.map((entry) => {
        let suffix = ''
        if (entry.location === 'uk_only') {
          suffix = ` (${this.$t('document.provider_uk_only')})`
        } else if (entry.location === 'overseas_only') {
          suffix = ` (${this.$t('document.provider_overseas_only')})`
        }
        return {
          title: `${entry.id}${suffix}`,
          value: entry.id,
        }
      })
      if (
        this.englishForm.provider &&
        !items.some((item) => item.value === this.englishForm.provider)
      ) {
        items.unshift({
          title: this.englishForm.provider,
          value: this.englishForm.provider,
        })
      }
      return items
    },

    testNameOptions() {
      const level = this.englishForm.level || this.requiredLevel
      const options = getSeltTestOptions(this.englishForm.provider, level)
      if (this.englishForm.testName && !options.includes(this.englishForm.testName)) {
        return [this.englishForm.testName, ...options]
      }
      return options
    },

    displayStatus() {
      return getEnglishDisplayStatus(this.englishForm, this.isLevelMismatch, this.requiredLevel)
    },
  },

  methods: {
    emitPatch(field, value) {
      if (this.englishForm[field] === value) return
      this.$emit('save', { [field]: value })
    },
  },
}
</script>

<template>
  <v-col cols="12">
    <v-card elevation="2" class="pa-3 rounded-lg bg-surface h-100">
      <v-card-title
        class="px-0 pt-0 d-flex align-center justify-space-between flex-wrap ga-2 text-wrap"
      >
        <div class="d-flex align-center ga-2">
          <v-icon icon="mdi-translate" color="primary"></v-icon>
          <span class="text-h5 font-weight-bold">{{
            $t('document.english_req', { level: requiredLevel })
          }}</span>
        </div>
        <v-chip
          :color="displayStatus.color"
          size="small"
          variant="flat"
          class="font-weight-bold rounded-lg"
        >
          {{ $t(displayStatus.textKey, displayStatus.params) }}
        </v-chip>
      </v-card-title>
      <v-card-text class="px-0 pb-0">
        <p class="text-caption text-medium-emphasis mb-3">
          {{ $t('document.english_desc', { level: requiredLevel }) }}
        </p>

        <v-alert
          v-if="isLevelMismatch"
          type="warning"
          variant="tonal"
          density="compact"
          class="mb-3 text-caption rounded-lg"
        >
          {{
            $t('document.english_mismatch_alert', {
              currentLevel: englishForm.level || 'B1',
              requiredLevel,
              date: formattedReferenceDate,
            })
          }}
        </v-alert>

        <v-alert
          v-else-if="requirementInfo && requirementInfo.isTransitionWindow"
          type="warning"
          variant="tonal"
          density="compact"
          class="mb-3 text-caption rounded-lg"
        >
          {{
            $t('document.english_transition_alert', {
              earliestDate: formattedReferenceDate,
              cutoffDate: formattedCutoffDate,
            })
          }}
        </v-alert>

        <v-alert
          v-else-if="requiredLevel === 'B2'"
          type="info"
          variant="tonal"
          density="compact"
          class="mb-3 text-caption rounded-lg"
        >
          {{ $t('document.english_b2_expected_info', { date: formattedReferenceDate }) }}
        </v-alert>

        <v-alert
          v-else-if="requirementInfo && requirementInfo.source === 'default'"
          type="info"
          variant="tonal"
          density="compact"
          class="mb-3 text-caption rounded-lg"
        >
          {{ $t('document.english_default_b1_hint') }}
        </v-alert>

        <v-row density="compact" align="start">
          <v-col cols="12" :sm="showLevelSelector ? 8 : 12">
            <v-select
              :model-value="englishForm.type"
              :items="pathwayItems"
              :label="$t('document.qual_type')"
              variant="outlined"
              density="compact"
              hide-details="auto"
              class="mb-3"
              @update:model-value="(val) => emitPatch('type', val)"
            ></v-select>
          </v-col>

          <v-col v-if="showLevelSelector" cols="12" sm="4">
            <v-select
              :model-value="englishForm.level"
              :items="levelItems"
              :label="$t('document.qual_level')"
              variant="outlined"
              density="compact"
              hide-details="auto"
              class="mb-3"
              @update:model-value="(val) => emitPatch('level', val)"
            ></v-select>
          </v-col>
        </v-row>

        <v-row v-if="isSelt" density="compact" align="start">
          <v-col cols="12" sm="6">
            <v-select
              :model-value="englishForm.provider"
              :items="providerItems"
              :label="$t('document.provider')"
              variant="outlined"
              density="compact"
              hide-details="auto"
              class="mb-3"
              @update:model-value="(val) => emitPatch('provider', val)"
            ></v-select>
          </v-col>

          <v-col cols="12" sm="6">
            <v-select
              :model-value="englishForm.testName"
              :items="testNameOptions"
              :label="$t('document.selt_test_name')"
              :hint="englishForm.level === 'B2' ? $t('document.selt_b2_facet_hint') : undefined"
              :persistent-hint="englishForm.level === 'B2'"
              variant="outlined"
              density="compact"
              hide-details="auto"
              class="mb-3"
              @update:model-value="(val) => emitPatch('testName', val)"
            ></v-select>
          </v-col>
        </v-row>

        <div class="mb-4" v-if="englishForm.type !== 'exempt'">
          <label class="text-caption font-weight-bold d-block mb-1">{{
            $t('document.test_status')
          }}</label>
          <v-btn-toggle
            :model-value="englishForm.status"
            mandatory
            color="primary"
            density="compact"
            class="w-100 rounded-lg"
            @update:model-value="(val) => emitPatch('status', val)"
          >
            <v-btn value="not_started" class="flex-grow-1 px-1" style="min-width: 0" size="small">{{
              $t('document.status_not_started')
            }}</v-btn>
            <v-btn value="scheduled" class="flex-grow-1 px-1" style="min-width: 0" size="small">{{
              $t('document.status_scheduled')
            }}</v-btn>
            <v-btn
              value="passed"
              class="flex-grow-1 px-1"
              style="min-width: 0"
              color="success"
              size="small"
              >{{ $t('document.status_passed') }}</v-btn
            >
          </v-btn-toggle>
        </div>

        <v-row density="compact" align="start">
          <v-col cols="12" sm="6">
            <v-text-field
              v-model="localTestDate"
              :label="$t('document.test_date')"
              type="date"
              variant="outlined"
              density="compact"
              hide-details="auto"
              class="mb-3"
              @change="emitPatch('testDate', localTestDate)"
            ></v-text-field>
          </v-col>

          <v-col cols="12" sm="6">
            <v-text-field
              v-model="localReferenceNo"
              :label="$t('document.ref_no')"
              placeholder="e.g. TCL/123456/2026"
              variant="outlined"
              density="compact"
              hide-details="auto"
              class="mb-3"
              @change="emitPatch('referenceNo', localReferenceNo)"
            ></v-text-field>
          </v-col>

          <v-col cols="12">
            <v-textarea
              v-model="localNotes"
              :label="$t('document.notes')"
              placeholder="Add reference details, certificate link, or verification note..."
              variant="outlined"
              density="compact"
              rows="2"
              hide-details="auto"
              @change="emitPatch('notes', localNotes)"
            ></v-textarea>
          </v-col>
        </v-row>
      </v-card-text>
    </v-card>
  </v-col>
</template>
