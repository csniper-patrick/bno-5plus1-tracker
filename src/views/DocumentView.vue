<script>
import { mapStores } from 'pinia'
import { useDocumentsStore } from '../stores/documents'
import { useAbsentsStore } from '../stores/absents'

import { useHead } from '@unhead/vue'
import { getSeoMeta } from '../utils/seo'

import DocumentHeaderCard from '../components/document/DocumentHeaderCard.vue'
import NationalInsuranceCard from '../components/document/NationalInsuranceCard.vue'
import LifeInUkCard from '../components/document/LifeInUkCard.vue'
import EnglishLanguageCard from '../components/document/EnglishLanguageCard.vue'
import AddressHistorySection from '../components/document/AddressHistorySection.vue'
import ResidenceChecklistSection from '../components/document/ResidenceChecklistSection.vue'
import DocumentVaultSection from '../components/document/DocumentVaultSection.vue'

/**
 * DocumentView Component
 *
 * Primary dashboard view for managing BNO 5+1 settlement document readiness.
 * Orchestrates modular subcomponents for readiness overview, National Insurance,
 * Life in the UK, English B1/B2, Address History, 5-Year Residence Evidence Checklist,
 * and the Encrypted Document Vault.
 */
export default {
  name: 'DocumentView',

  setup() {
    useHead(getSeoMeta('documents'))
  },

  components: {
    DocumentHeaderCard,
    NationalInsuranceCard,
    LifeInUkCard,
    EnglishLanguageCard,
    AddressHistorySection,
    ResidenceChecklistSection,
    DocumentVaultSection,
  },

  data() {
    return {
      // Local reactive form mirrors synced from Pinia documents store
      lifeForm: {
        status: 'not_started',
        testDate: '',
        urn: '',
        testCenter: '',
        notes: '',
      },

      ninForm: {
        number: '',
        status: 'not_applied',
        notes: '',
      },

      // Global snackbar feedback state
      snackbar: {
        show: false,
        text: '',
        color: 'success',
      },
    }
  },

  computed: {
    ...mapStores(useDocumentsStore, useAbsentsStore),
  },

  watch: {
    'documentsStore.lifeInUk': {
      deep: true,
      immediate: true,
      handler(newVal) {
        if (newVal) {
          this.lifeForm = { ...newVal }
        }
      },
    },

    'documentsStore.nationalInsurance': {
      deep: true,
      immediate: true,
      handler(newVal) {
        if (newVal) {
          this.ninForm = { ...newVal }
        }
      },
    },
  },

  methods: {
    /**
     * Saves updated Life in the UK form state to Pinia store.
     */
    saveLifeInUk() {
      this.documentsStore.updateLifeInUk(this.lifeForm)
      this.showSnackbar(this.$t('document.life_saved'), 'success')
    },

    /**
     * Saves an updated English language qualification patch to Pinia store.
     * @param {Object} patch
     */
    saveEnglishTest(patch) {
      this.documentsStore.updateEnglishTest(patch)
      this.showSnackbar(this.$t('document.english_saved'), 'success')
    },

    /**
     * Saves updated National Insurance details to Pinia store.
     */
    saveNationalInsurance() {
      this.documentsStore.updateNationalInsurance(this.ninForm)
      this.showSnackbar(this.$t('document.nin_saved'), 'success')
    },

    /**
     * Shows snackbar toast message.
     * @param {string} text - Message text.
     * @param {string} [color='success'] - Vuetify color.
     */
    showSnackbar(text, color = 'success') {
      this.snackbar = {
        show: true,
        text,
        color,
      }
    },

    /**
     * Triggers DocumentVaultSection upload dialog pre-linked to an address record.
     * @param {Object} item - Address record object.
     */
    handleAttachAddressFile(item) {
      if (this.$refs.vaultSection) {
        this.$refs.vaultSection.openAttachAddressFileDialog(item)
      }
    },

    /**
     * Triggers DocumentVaultSection attached viewer dialog for an address record.
     * @param {Object} item - Address record object.
     */
    handleViewAttachedAddressFiles(item) {
      if (this.$refs.vaultSection) {
        this.$refs.vaultSection.openAttachedAddressFilesDialog(item)
      }
    },

    /**
     * Triggers DocumentVaultSection upload dialog pre-linked to a checklist item.
     * @param {Object} payload - { year, item }
     */
    handleAttachChecklistFile(payload) {
      if (this.$refs.vaultSection) {
        this.$refs.vaultSection.openAttachFileDialog(payload.year, payload.item)
      }
    },

    /**
     * Triggers DocumentVaultSection attached viewer dialog for a checklist item.
     * @param {Object} payload - { year, item }
     */
    handleViewAttachedChecklistFiles(payload) {
      if (this.$refs.vaultSection) {
        this.$refs.vaultSection.openAttachedFilesDialog(payload.year, payload.item)
      }
    },
  },
}
</script>

<template>
  <div class="d-flex flex-column ga-6">
    <!-- Top Row: Document Tracker Title Card, Overall Readiness & National Insurance -->
    <div class="document-top-container">
      <v-row density="default" align="start" class="document-top-row">
        <DocumentHeaderCard class="doc-top-header" />
        <NationalInsuranceCard
          class="doc-top-ni"
          :nin-form="ninForm"
          @save="saveNationalInsurance"
          @show-snackbar="showSnackbar"
        />
      </v-row>
    </div>

    <!-- Qualification Cards (container-aware: 1-up -> 2-up) -->
    <div class="document-qual-container">
      <v-row density="default" align="start" class="document-qual-row">
        <LifeInUkCard class="doc-qual-col" :life-form="lifeForm" @save="saveLifeInUk" />
        <EnglishLanguageCard
          class="doc-qual-col"
          :english-form="documentsStore.englishTest"
          :requirement-info="documentsStore.englishRequirementInfo"
          :is-level-mismatch="documentsStore.isEnglishLevelMismatch"
          @save="saveEnglishTest"
        />
      </v-row>
    </div>

    <!-- Second Row: UK Address History & 5-Year Continuous Residence Evidence Checklist -->
    <div class="document-records-container">
      <v-row density="default" class="document-records-row">
        <AddressHistorySection
          class="doc-records-col"
          @attach-file="handleAttachAddressFile"
          @view-attached="handleViewAttachedAddressFiles"
          @show-snackbar="showSnackbar"
        />
        <ResidenceChecklistSection
          class="doc-records-col"
          @attach-file="handleAttachChecklistFile"
          @view-attached="handleViewAttachedChecklistFiles"
          @show-snackbar="showSnackbar"
        />
      </v-row>
    </div>

    <!-- Third Row: Document Vault Section -->
    <DocumentVaultSection ref="vaultSection" @show-snackbar="showSnackbar" />

    <!-- Global Snackbar Notification -->
    <v-snackbar
      v-model="snackbar.show"
      :color="snackbar.color"
      timeout="3000"
      location="bottom end"
    >
      {{ snackbar.text }}
      <template v-slot:actions>
        <v-btn variant="text" size="small" @click="snackbar.show = false">{{
          $t('app.close')
        }}</v-btn>
      </template>
    </v-snackbar>
  </div>
</template>

<style scoped>
.document-top-container {
  container-type: inline-size;
  container-name: document-top;
}

.document-qual-container {
  container-type: inline-size;
  container-name: document-qual;
}

.document-records-container {
  container-type: inline-size;
  container-name: document-records;
}

@container document-top (min-width: 1040px) {
  .document-top-row > :deep(.doc-top-header) {
    --v-col-size: 8;
  }

  .document-top-row > :deep(.doc-top-ni) {
    --v-col-size: 4;
  }
}

@container document-qual (min-width: 760px) {
  .document-qual-row > :deep(.doc-qual-col) {
    --v-col-size: 6;
  }
}

@container document-records (min-width: 1040px) {
  .document-records-row > :deep(.doc-records-col) {
    --v-col-size: 6;
  }
}
</style>
