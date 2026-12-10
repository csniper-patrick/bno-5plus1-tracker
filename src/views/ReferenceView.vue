<script>
import { useHead } from '@unhead/vue'
import { getSeoMeta } from '../utils/seo'
import { getSocialPlatformConfig } from '../constants/social'

/**
 * ReferenceView Component
 *
 * Reference & Official Guidance page presenting curated official UK Government guidance,
 * policy statements, settlement requirements, and qualification portals
 * for Hong Kong British National (Overseas) (BNO) visa holders.
 */
export default {
  name: 'ReferenceView',

  setup() {
    useHead(getSeoMeta('reference'))
  },

  data() {
    return {
      searchQuery: '',
      selectedCategory: 'All',
      selectedSourceType: 'All',

      /** Global snackbar notification state */
      snackbar: {
        show: false,
        text: '',
        color: 'success',
      },

      /** Curated list of useful official and 3rd-party reference links */
      links: [
        {
          id: 'gitlab-repository',
          category: 'Tools & Source',
          url:
            import.meta.env.VITE_CI_PROJECT_URL || 'https://gitlab.com/CSniper/bno-5plus1-tracker',
          icon: 'mdi-gitlab',
          color: 'orange-darken-3',
          isOfficial: false,
        },
        {
          id: 'bno-visa-overview',
          category: 'Visa Extension',
          url: 'https://www.gov.uk/british-national-overseas-bno-visa',
          icon: 'mdi-earth',
          color: 'cyan-darken-2',
          isOfficial: true,
        },
        {
          id: 'bno-visa-extend',
          category: 'Visa Extension',
          url: 'https://www.gov.uk/british-national-overseas-bno-visa/extend-your-visa',
          icon: 'mdi-clock-fast',
          color: 'blue-darken-2',
          isOfficial: true,
        },
        {
          id: 'bno-extension-fees',
          category: 'Visa Extension',
          url: 'https://www.gov.uk/british-national-overseas-bno-visa/how-much-it-costs',
          icon: 'mdi-currency-gbp',
          color: 'green-darken-2',
          isOfficial: true,
        },
        {
          id: 'bno-dependants-extension',
          category: 'Visa Extension',
          url: 'https://www.gov.uk/british-national-overseas-bno-visa/your-family-members',
          icon: 'mdi-account-group-outline',
          color: 'purple-darken-1',
          isOfficial: true,
        },
        {
          id: 'uk-immigration-id-app',
          category: 'Visa Extension',
          url: 'https://www.gov.uk/guidance/using-the-uk-immigration-id-check-app',
          icon: 'mdi-cellphone-check',
          color: 'deep-orange-darken-1',
          isOfficial: true,
        },
        {
          id: 'bno-switch-visa',
          category: 'Visa Extension',
          url: 'https://www.gov.uk/british-national-overseas-bno-visa/switch-to-this-visa',
          icon: 'mdi-swap-horizontal-bold',
          color: 'teal-darken-2',
          isOfficial: true,
        },
        {
          id: 'bno-settle',
          category: 'BNO Settlement',
          url: 'https://www.gov.uk/british-national-overseas-bno-visa/settle-in-the-uk',
          icon: 'mdi-passport',
          color: 'primary',
          isOfficial: true,
        },
        {
          id: 'bno-ilr-overview',
          category: 'BNO Settlement',
          url: 'https://www.gov.uk/indefinite-leave-to-remain',
          icon: 'mdi-shield-crown-outline',
          color: 'primary',
          isOfficial: true,
        },
        {
          id: 'appendix-continuous-residence',
          category: 'BNO Settlement',
          url: 'https://www.gov.uk/guidance/immigration-rules/immigration-rules-appendix-continuous-residence',
          icon: 'mdi-scale-balance',
          color: 'teal-darken-2',
          isOfficial: true,
        },
        {
          id: 'bno-policy-statement',
          category: 'Policy & Guidance',
          url: 'https://www.gov.uk/government/publications/hong-kong-bno-visa-policy-statement/hong-kong-british-national-overseas-visa-policy-statement-plain-text-version',
          icon: 'mdi-file-document-outline',
          color: 'indigo-darken-1',
          isOfficial: true,
        },
        {
          id: 'continuous-residence-guidance',
          category: 'Policy & Guidance',
          url: 'https://www.gov.uk/government/publications/continuous-residence',
          icon: 'mdi-book-open-outline',
          color: 'teal-darken-1',
          isOfficial: true,
        },
        {
          id: 'bno-caseworker-guidance',
          category: 'Policy & Guidance',
          url: 'https://www.gov.uk/government/publications/hong-kong-british-national-overseas-route',
          icon: 'mdi-file-account-outline',
          color: 'indigo-darken-2',
          isOfficial: true,
        },
        {
          id: 'bno-immigration-rules-appendix-hk',
          category: 'Policy & Guidance',
          url: 'https://www.gov.uk/guidance/immigration-rules/immigration-rules-appendix-hong-kong-british-national-overseas',
          icon: 'mdi-gavel',
          color: 'blue-grey-darken-2',
          isOfficial: true,
        },
        {
          id: 'statement-of-changes-hc584',
          category: 'Policy & Guidance',
          url: 'https://www.gov.uk/government/publications/statement-of-changes-to-the-immigration-rules-hc-584-3-september-2026/statement-of-changes-to-the-immigration-rules-hc-584-3-september-2026-accessible',
          icon: 'mdi-file-document-edit-outline',
          color: 'deep-purple-darken-2',
          isOfficial: true,
        },
        {
          id: 'statement-of-changes-hc791',
          category: 'Policy & Guidance',
          url: 'https://www.gov.uk/government/publications/statement-of-changes-to-the-immigration-rules-hc-791-10-december-2026',
          icon: 'mdi-file-document-edit-outline',
          color: 'deep-purple-darken-2',
          isOfficial: true,
        },
        {
          id: 'parliament-wq-48899-bno-b2',
          category: 'Policy & Guidance',
          url: 'https://questions-statements.parliament.uk/written-questions/detail/2026-12-02/48899',
          icon: 'mdi-comment-question-outline',
          color: 'deep-purple-darken-2',
          isOfficial: true,
        },
        {
          id: 'parliament-bno-briefing',
          category: 'Policy & Guidance',
          url: 'https://commonslibrary.parliament.uk/research-briefings/cbp-8939/',
          icon: 'mdi-library-shelves',
          color: 'deep-purple-darken-2',
          isOfficial: true,
        },
        {
          id: 'bno-change-of-conditions-nrpf',
          category: 'Policy & Guidance',
          url: 'https://www.gov.uk/government/publications/application-for-change-of-conditions-of-leave-to-allow-access-to-public-funds-if-your-circumstances-change',
          icon: 'mdi-hand-heart-outline',
          color: 'pink-darken-2',
          isOfficial: true,
        },
        {
          id: 'hong-kong-watch',
          category: 'Policy & Guidance',
          url: 'https://www.hongkongwatch.org/',
          icon: 'mdi-eye-outline',
          color: 'indigo-darken-3',
          isOfficial: false,
          socials: [
            { platform: 'facebook', url: 'https://www.facebook.com/HongKongWatchOrg' },
            { platform: 'instagram', url: 'https://www.instagram.com/hongkongwatchorg/' },
            { platform: 'threads', url: 'https://www.threads.net/@hongkongwatchorg' },
            { platform: 'x', url: 'https://x.com/hk_watch' },
            { platform: 'youtube', url: 'https://youtube.com/c/hongkongwatch' },
            { platform: 'linkedin', url: 'https://www.linkedin.com/company/hong-kong-watch/' },
          ],
        },
        {
          id: 'migration-observatory-oxford',
          category: 'Policy & Guidance',
          url: 'https://migrationobservatory.ox.ac.uk/',
          icon: 'mdi-school-outline',
          color: 'blue-grey-darken-3',
          isOfficial: false,
          socials: [
            { platform: 'x', url: 'https://x.com/migobs' },
            { platform: 'youtube', url: 'https://www.youtube.com/@MigrationObservatory' },
            {
              platform: 'linkedin',
              url: 'https://www.linkedin.com/company/the-migration-observatory/',
            },
          ],
        },
        {
          id: 'apply-national-insurance-number',
          category: 'Tax & Residence',
          url: 'https://www.gov.uk/apply-national-insurance-number',
          icon: 'mdi-card-text-outline',
          color: 'teal-darken-2',
          isOfficial: true,
        },
        {
          id: 'tax-foreign-income',
          category: 'Tax & Residence',
          url: 'https://www.gov.uk/tax-foreign-income',
          icon: 'mdi-cash-multiple',
          color: 'teal-darken-3',
          isOfficial: true,
        },
        {
          id: 'hmrc-statutory-residence-test',
          category: 'Tax & Residence',
          url: 'https://www.gov.uk/government/publications/rdr3-statutory-residence-test-srt',
          icon: 'mdi-calculator-variant-outline',
          color: 'teal-darken-3',
          isOfficial: true,
        },
        {
          id: 'prove-right-to-work',
          category: 'Living & Rights',
          url: 'https://www.gov.uk/prove-right-to-work',
          icon: 'mdi-briefcase-check-outline',
          color: 'blue-darken-3',
          isOfficial: true,
        },
        {
          id: 'prove-right-to-rent',
          category: 'Living & Rights',
          url: 'https://www.gov.uk/prove-right-to-rent',
          icon: 'mdi-home-city-outline',
          color: 'brown-darken-1',
          isOfficial: true,
        },
        {
          id: 'view-prove-immigration-status',
          category: 'Living & Rights',
          url: 'https://www.gov.uk/view-prove-immigration-status',
          icon: 'mdi-account-badge-outline',
          color: 'cyan-darken-3',
          isOfficial: true,
        },
        {
          id: 'register-to-vote-uk',
          category: 'Living & Rights',
          url: 'https://www.gov.uk/register-to-vote',
          icon: 'mdi-vote-outline',
          color: 'deep-orange-darken-2',
          isOfficial: true,
        },
        {
          id: 'nhs-ghic',
          category: 'Living & Rights',
          url: 'https://www.nhs.uk/using-the-nhs/healthcare-abroad/apply-for-a-free-uk-global-health-insurance-card-ghic/',
          icon: 'mdi-card-account-details-outline',
          color: 'teal-darken-1',
          isOfficial: true,
        },
        {
          id: 'home-fee-status-guidance',
          category: 'Living & Rights',
          url: 'https://www.ukcisa.org.uk/',
          icon: 'mdi-school',
          color: 'light-blue-darken-3',
          isOfficial: true,
          socials: [
            { platform: 'facebook', url: 'https://www.facebook.com/UKCISA' },
            { platform: 'instagram', url: 'https://www.instagram.com/ukcisa_/' },
            { platform: 'threads', url: 'https://www.threads.net/@ukcisa_' },
            { platform: 'x', url: 'https://x.com/ukcisa' },
            { platform: 'linkedin', url: 'https://www.linkedin.com/company/ukcisa/' },
          ],
        },
        {
          id: 'hkb-hongkongers-in-britain',
          category: 'Living & Rights',
          url: 'https://www.hongkongers.org.uk/',
          icon: 'mdi-account-group',
          color: 'deep-orange-darken-3',
          isOfficial: false,
          socials: [
            { platform: 'facebook', url: 'https://www.facebook.com/HongkongersUK/' },
            { platform: 'instagram', url: 'https://www.instagram.com/hongkongersuk/' },
            { platform: 'threads', url: 'https://www.threads.net/@hongkongersuk' },
            { platform: 'x', url: 'https://x.com/HongkongersUK' },
          ],
        },
        {
          id: 'citizens-advice-uk',
          category: 'Living & Rights',
          url: 'https://www.citizensadvice.org.uk/',
          icon: 'mdi-human-handsup',
          color: 'blue-darken-4',
          isOfficial: false,
          socials: [
            { platform: 'facebook', url: 'https://www.facebook.com/citizensadvice' },
            { platform: 'x', url: 'https://x.com/CitizensAdvice' },
            { platform: 'youtube', url: 'https://www.youtube.com/@CitizensAdvice' },
            { platform: 'linkedin', url: 'https://www.linkedin.com/company/citizens-advice/' },
          ],
        },
        {
          id: 'hong-kong-well-uk',
          category: 'Living & Rights',
          url: 'https://www.hongkongwell.uk/',
          icon: 'mdi-heart-pulse',
          color: 'teal-darken-2',
          isOfficial: false,
          socials: [
            { platform: 'facebook', url: 'https://www.facebook.com/hongkongwelluk' },
            { platform: 'instagram', url: 'https://www.instagram.com/hongkongwelluk/' },
          ],
        },
        {
          id: 'hong-kong-aid',
          category: 'Living & Rights',
          url: 'https://www.hkaid.org.uk/',
          icon: 'mdi-hand-heart',
          color: 'deep-purple-darken-2',
          isOfficial: false,
          socials: [
            { platform: 'facebook', url: 'https://www.facebook.com/hkaiduk' },
            { platform: 'instagram', url: 'https://www.instagram.com/hkaiduk/' },
            { platform: 'threads', url: 'https://www.threads.net/@hkaiduk' },
            { platform: 'x', url: 'https://x.com/hkaiduk' },
            { platform: 'linkedin', url: 'https://www.linkedin.com/company/hkaiduk/' },
          ],
        },
        {
          id: 'life-in-uk-test',
          category: 'Qualifications & Tests',
          url: 'https://www.gov.uk/life-in-the-uk-test',
          icon: 'mdi-school-outline',
          color: 'amber-darken-3',
          isOfficial: true,
        },
        {
          id: 'english-language-requirement',
          category: 'Qualifications & Tests',
          url: 'https://www.gov.uk/english-language',
          icon: 'mdi-translate',
          color: 'deep-purple-darken-1',
          isOfficial: true,
        },
        {
          id: 'ecctis-qualification-recognition',
          category: 'Qualifications & Tests',
          url: 'https://www.ecctis.com/',
          icon: 'mdi-certificate-outline',
          color: 'purple-darken-2',
          isOfficial: true,
          socials: [{ platform: 'linkedin', url: 'https://www.linkedin.com/company/ecctis' }],
        },
        {
          id: 'register-citizenship-bno',
          category: 'Citizenship',
          url: 'https://www.gov.uk/register-british-citizen/british-national-overseas',
          icon: 'mdi-crown-outline',
          color: 'red-darken-3',
          isOfficial: true,
        },
        {
          id: 'apply-citizenship-naturalisation',
          category: 'Citizenship',
          url: 'https://www.gov.uk/apply-citizenship-indefinite-leave-to-remain',
          icon: 'mdi-passport-check',
          color: 'red-darken-2',
          isOfficial: true,
        },
        {
          id: 'good-character-guidance',
          category: 'Citizenship',
          url: 'https://www.gov.uk/government/publications/good-character-nationality-policy-guidance',
          icon: 'mdi-shield-check-outline',
          color: 'red-darken-3',
          isOfficial: true,
        },
        {
          id: 'uk-eta-guidance',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/electronic-travel-authorisation',
          icon: 'mdi-airplane-check',
          color: 'cyan-darken-3',
          isOfficial: true,
        },
        {
          id: 'uk-eta-check-eligibility',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/guidance/check-when-you-can-get-an-electronic-travel-authorisation-eta',
          icon: 'mdi-passport-biometric',
          color: 'teal-darken-2',
          isOfficial: true,
        },
        {
          id: 'gov-uk-check-visa',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/check-uk-visa',
          icon: 'mdi-card-search-outline',
          color: 'blue-darken-3',
          isOfficial: true,
        },
        {
          id: 'uk-evisa-travel-guidance',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/guidance/online-immigration-status-evisa',
          icon: 'mdi-airplane-landing',
          color: 'indigo-darken-2',
          isOfficial: true,
        },
        {
          id: 'uk-eta-app-guidance',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/guidance/using-the-uk-eta-app',
          icon: 'mdi-cellphone-key',
          color: 'deep-purple-darken-1',
          isOfficial: true,
        },
        {
          id: 'uk-emergency-travel-document',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/emergency-travel-document',
          icon: 'mdi-passport-alert',
          color: 'red-darken-3',
          isOfficial: true,
        },
        {
          id: 'uk-urgent-passport-service',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/get-a-passport-urgently',
          icon: 'mdi-clock-fast',
          color: 'orange-darken-3',
          isOfficial: true,
        },
        {
          id: 'uk-report-lost-stolen-passport',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/report-a-lost-or-stolen-passport',
          icon: 'mdi-shield-alert-outline',
          color: 'deep-orange-darken-2',
          isOfficial: true,
        },
        {
          id: 'uk-find-embassy-abroad',
          category: 'Travel & Entry',
          url: 'https://www.gov.uk/world/embassies',
          icon: 'mdi-city-variant-outline',
          color: 'blue-grey-darken-2',
          isOfficial: true,
        },
      ],
    }
  },

  computed: {
    categoriesMap() {
      return [
        { key: 'All', label: this.$t('reference.all') },
        { key: 'Visa Extension', label: this.$t('reference.cat_visa_extension') },
        { key: 'BNO Settlement', label: this.$t('reference.cat_bno_settlement') },
        { key: 'Policy & Guidance', label: this.$t('reference.cat_policy_guidance') },
        { key: 'Tax & Residence', label: this.$t('reference.cat_tax_residence') },
        { key: 'Living & Rights', label: this.$t('reference.cat_living_rights') },
        { key: 'Qualifications & Tests', label: this.$t('reference.cat_qualifications') },
        { key: 'Citizenship', label: this.$t('reference.cat_citizenship') },
        { key: 'Travel & Entry', label: this.$t('reference.cat_travel_entry') },
        { key: 'Tools & Source', label: this.$t('reference.cat_tools') },
      ]
    },

    sourceTypesMap() {
      return [
        { key: 'All', label: this.$t('reference.all') },
        { key: 'Official', label: this.$t('reference.official_source') },
        { key: '3rd Party', label: this.$t('reference.third_party_source') },
      ]
    },

    translatedLinks() {
      return this.links.map((link) => {
        const key = link.id.replace(/-/g, '_')
        const i18nPath = `reference.links.${key}`
        const catMap = this.categoriesMap.find((c) => c.key === link.category)
        const rawHighlights = this.$tm(`${i18nPath}.highlights`)

        return {
          ...link,
          title: this.$t(`${i18nPath}.title`),
          categoryLabel: catMap ? catMap.label : link.category,
          badge: this.$t(`${i18nPath}.badge`),
          description: this.$t(`${i18nPath}.description`),
          highlights: Array.isArray(rawHighlights) ? rawHighlights : [],
        }
      })
    },

    /**
     * Filtered list of links based on selected category, source type, and text query.
     * @returns {Array}
     */
    filteredLinks() {
      return this.translatedLinks.filter((link) => {
        const matchesCategory =
          this.selectedCategory === 'All' || link.category === this.selectedCategory
        const matchesSourceType =
          this.selectedSourceType === 'All' ||
          (this.selectedSourceType === 'Official' && link.isOfficial) ||
          (this.selectedSourceType === '3rd Party' && !link.isOfficial)
        const query = this.searchQuery.trim().toLowerCase()
        if (!query) return matchesCategory && matchesSourceType

        const matchesTitle = link.title.toLowerCase().includes(query)
        const matchesDesc = link.description.toLowerCase().includes(query)
        const matchesHighlights = link.highlights.some((h) =>
          String(h).toLowerCase().includes(query),
        )

        return (
          matchesCategory && matchesSourceType && (matchesTitle || matchesDesc || matchesHighlights)
        )
      })
    },

    /**
     * Total number of links grouped by category.
     * @returns {Record<string, number>}
     */
    categoryCounts() {
      const counts = { All: this.links.length }
      for (const link of this.links) {
        counts[link.category] = (counts[link.category] || 0) + 1
      }
      return counts
    },

    /**
     * Total number of links grouped by source type.
     * @returns {Record<string, number>}
     */
    sourceCounts() {
      return {
        All: this.links.length,
        Official: this.links.filter((l) => l.isOfficial).length,
        '3rd Party': this.links.filter((l) => !l.isOfficial).length,
      }
    },

    /**
     * Checks if any filter or search query is currently active.
     * @returns {boolean}
     */
    hasActiveFilters() {
      return (
        Boolean(this.searchQuery && this.searchQuery.trim()) ||
        this.selectedCategory !== 'All' ||
        this.selectedSourceType !== 'All'
      )
    },
  },

  methods: {
    /**
     * Resets search query, selected category, and source type filters.
     */
    resetFilters() {
      this.searchQuery = ''
      this.selectedCategory = 'All'
      this.selectedSourceType = 'All'
    },

    /**
     * Copies link URL to clipboard and triggers feedback snackbar.
     * @param {string} url - Link URL to copy.
     */
    async copyLinkUrl(url) {
      try {
        await navigator.clipboard.writeText(url)
        this.showSnackbar(this.$t('reference.link_copied'), 'success')
      } catch (err) {
        const textArea = document.createElement('textarea')
        textArea.value = url
        document.body.appendChild(textArea)
        textArea.select()
        document.execCommand('copy')
        document.body.removeChild(textArea)
        this.showSnackbar(this.$t('reference.link_copied'), 'success')
      }
    },

    /**
     * Displays a snackbar notification.
     * @param {string} text - Message text.
     * @param {string} [color='success'] - Color theme.
     */
    showSnackbar(text, color = 'success') {
      this.snackbar = {
        show: true,
        text,
        color,
      }
    },

    /**
     * Returns unified configuration for a given social platform.
     * @param {string} platform - Social platform name.
     * @returns {object} Platform configuration object.
     */
    getSocialConfig(platform) {
      return getSocialPlatformConfig(platform)
    },

    /**
     * Returns the Material Design icon for a given social platform.
     * @param {string} platform - Social platform name.
     * @returns {string|undefined} MDI icon class.
     */
    getSocialIcon(platform) {
      return this.getSocialConfig(platform).icon
    },

    /**
     * Returns the brand color for a given social platform,
     * dynamically optimized for light and dark theme contrast (WCAG AA).
     * @param {string} platform - Social platform name.
     * @returns {string|undefined} Brand color string or undefined for currentColor.
     */
    getSocialColor(platform) {
      const isDark = Boolean(this.$vuetify?.theme?.global?.current?.dark)
      const config = this.getSocialConfig(platform)
      return isDark ? config.colorDark : config.colorLight
    },

    /**
     * Returns the user-facing label for a given social platform.
     * @param {string} platform - Social platform name.
     * @returns {string} Platform label.
     */
    getSocialLabel(platform) {
      return this.getSocialConfig(platform).label
    },

    /**
     * Returns the action button label depending on resource type.
     * @param {Object} item - Reference link item.
     * @returns {string} Button label.
     */
    getActionBtnLabel(item) {
      if (item.isOfficial) {
        return this.$t('reference.visit_official')
      }
      if (item.id === 'gitlab-repository') {
        return this.$t('reference.visit_repo')
      }
      return this.$t('reference.visit_website')
    },
  },
}
</script>

<template>
  <div>
    <!-- Page Header & Overview Card -->
    <v-card elevation="2" class="pa-3 pa-sm-4 rounded-lg bg-surface mb-6">
      <v-card-title class="px-0 pt-0 d-flex align-center flex-wrap ga-2">
        <div class="d-flex align-center">
          <v-icon icon="mdi-bookshelf" color="primary" class="mr-2" size="large"></v-icon>
          <span class="text-h5 font-weight-bold">{{ $t('reference.title') }}</span>
        </div>
        <v-chip
          size="small"
          color="info"
          variant="flat"
          class="font-weight-bold ml-sm-auto"
          prepend-icon="mdi-format-list-checks"
        >
          {{ $t('reference.curated_badge') }}
        </v-chip>
      </v-card-title>

      <p class="text-body-2 text-medium-emphasis ma-0">
        {{ $t('reference.subtitle') }}
      </p>

      <v-alert
        type="info"
        variant="tonal"
        icon="mdi-information-outline"
        class="mt-3 text-caption"
        density="compact"
      >
        <i18n-t keypath="reference.sources_notice_body" scope="global">
          <template #code>
            <code>gov.uk</code>
          </template>
          <template #officialTag>
            <v-chip
              size="x-small"
              color="success"
              variant="flat"
              density="compact"
              class="mx-1 font-weight-bold"
            >
              {{ $t('reference.official_source') }}
            </v-chip>
          </template>
          <template #thirdPartyTag>
            <v-chip
              size="x-small"
              color="warning"
              variant="flat"
              density="compact"
              class="mx-1 font-weight-bold"
            >
              {{ $t('reference.third_party_source') }}
            </v-chip>
          </template>
        </i18n-t>
      </v-alert>
    </v-card>

    <!-- Search & Category / Source Type Filters -->
    <v-card elevation="1" class="pa-4 rounded-lg bg-surface mb-6">
      <!-- Top Row: Search Input + Source Type Filter + Quick Reset -->
      <v-row align="center">
        <v-col cols="12" md="6">
          <v-text-field
            v-model="searchQuery"
            prepend-inner-icon="mdi-magnify"
            :label="$t('reference.search_placeholder')"
            variant="outlined"
            density="compact"
            hide-details
            clearable
          ></v-text-field>
        </v-col>

        <v-col cols="12" md="6" class="d-flex align-center flex-wrap ga-2 justify-md-end">
          <div class="d-flex align-center ga-1">
            <span class="text-caption text-medium-emphasis font-weight-bold">
              {{ $t('reference.source_filter') }}
            </span>
            <v-chip-group v-model="selectedSourceType" mandatory>
              <v-chip
                v-for="st in sourceTypesMap"
                :key="st.key"
                :value="st.key"
                size="small"
                :variant="selectedSourceType === st.key ? 'flat' : 'outlined'"
                color="primary"
                :class="
                  selectedSourceType === st.key
                    ? 'text-white font-weight-bold'
                    : 'font-weight-medium'
                "
              >
                {{ st.label }}
                <span
                  class="ml-1 text-caption"
                  :class="
                    selectedSourceType === st.key
                      ? 'text-white font-weight-bold'
                      : 'text-medium-emphasis'
                  "
                >
                  ({{ sourceCounts[st.key] || 0 }})
                </span>
              </v-chip>
            </v-chip-group>
          </div>

          <v-btn
            v-if="hasActiveFilters"
            size="small"
            variant="text"
            color="error"
            density="compact"
            prepend-icon="mdi-filter-off-outline"
            class="text-caption"
            @click="resetFilters"
          >
            {{ $t('reference.reset_filters') }}
          </v-btn>
        </v-col>
      </v-row>

      <v-divider class="my-3"></v-divider>

      <!-- Bottom Row: Category Filter Chips & Results Count -->
      <div>
        <div class="d-flex align-center justify-space-between mb-2">
          <div class="d-flex align-center ga-1">
            <v-icon icon="mdi-tag-multiple-outline" size="16" color="primary"></v-icon>
            <span class="text-caption text-medium-emphasis font-weight-bold text-uppercase">
              {{ $t('reference.category_filter') }}
            </span>
          </div>
          <span class="text-caption text-medium-emphasis font-weight-medium">
            {{
              $t('reference.showing_results', {
                count: filteredLinks.length,
                total: links.length,
              })
            }}
          </span>
        </div>

        <v-chip-group v-model="selectedCategory" mandatory column>
          <v-chip
            v-for="cat in categoriesMap"
            :key="cat.key"
            :value="cat.key"
            size="small"
            :variant="selectedCategory === cat.key ? 'flat' : 'outlined'"
            color="primary"
            :class="
              selectedCategory === cat.key ? 'text-white font-weight-bold' : 'font-weight-medium'
            "
            class="my-1"
          >
            {{ cat.label }}
            <span
              class="ml-1 text-caption"
              :class="
                selectedCategory === cat.key
                  ? 'text-white font-weight-bold'
                  : 'text-medium-emphasis'
              "
            >
              ({{ categoryCounts[cat.key] || 0 }})
            </span>
          </v-chip>
        </v-chip-group>
      </div>
    </v-card>

    <!-- Cards Grid -->
    <v-row v-if="filteredLinks.length > 0">
      <v-col v-for="item in filteredLinks" :key="item.id" cols="12" md="6" lg="6">
        <v-card
          elevation="2"
          class="h-100 d-flex flex-column rounded-lg bg-surface border-opacity-25"
          hover
        >
          <!-- Card Header -->
          <div class="pa-4 pb-2">
            <div class="d-flex align-start ga-3">
              <v-avatar
                :color="item.color"
                size="40"
                rounded="lg"
                class="elevation-1 flex-shrink-0"
              >
                <v-icon :icon="item.icon" color="white" size="22"></v-icon>
              </v-avatar>
              <div class="flex-grow-1">
                <div
                  class="text-subtitle-1 font-weight-bold text-wrap leading-tight text-high-emphasis"
                >
                  {{ item.title }}
                </div>
                <div class="mt-1 d-flex align-center ga-2 flex-wrap">
                  <v-chip
                    size="x-small"
                    :color="item.isOfficial ? 'success' : 'warning'"
                    variant="tonal"
                    class="font-weight-bold"
                    :prepend-icon="
                      item.isOfficial ? 'mdi-shield-check-outline' : 'mdi-account-group-outline'
                    "
                  >
                    {{
                      item.isOfficial
                        ? $t('reference.official_source')
                        : $t('reference.third_party_source')
                    }}
                  </v-chip>
                  <v-chip
                    size="x-small"
                    :color="item.color"
                    variant="flat"
                    class="font-weight-bold"
                  >
                    {{ item.categoryLabel || item.category }}
                  </v-chip>
                  <v-chip
                    size="x-small"
                    color="secondary"
                    variant="tonal"
                    class="font-weight-medium"
                  >
                    {{ item.badge }}
                  </v-chip>
                </div>
              </div>
            </div>
          </div>

          <v-divider></v-divider>

          <!-- Card Content -->
          <v-card-text class="flex-grow-1 px-4 py-3">
            <p class="text-body-2 mb-3 text-high-emphasis">
              {{ item.description }}
            </p>

            <div class="text-caption font-weight-bold text-uppercase text-medium-emphasis mb-2">
              {{ $t('reference.key_takeaways') }}
            </div>

            <v-list density="compact" class="pa-0 bg-transparent">
              <v-list-item
                v-for="(highlight, idx) in item.highlights"
                :key="idx"
                density="compact"
                class="px-0 min-height-0 py-1"
              >
                <template v-slot:prepend>
                  <v-icon
                    icon="mdi-check-circle-outline"
                    color="success"
                    size="small"
                    class="mr-2"
                  ></v-icon>
                </template>
                <v-list-item-title
                  class="text-caption text-wrap leading-normal"
                  style="white-space: normal"
                >
                  {{ highlight }}
                </v-list-item-title>
              </v-list-item>
            </v-list>
          </v-card-text>

          <v-divider></v-divider>

          <!-- Card Actions -->
          <v-card-actions
            class="px-4 py-3 bg-surface d-flex justify-space-between align-center flex-wrap ga-2"
          >
            <v-btn
              size="small"
              variant="text"
              color="medium-emphasis"
              prepend-icon="mdi-content-copy"
              @click="copyLinkUrl(item.url)"
            >
              {{ $t('reference.copy_link') }}
            </v-btn>

            <div class="d-flex align-center ga-1 flex-wrap">
              <!-- Social Media Channels for NGOs & Organizations -->
              <template v-if="item.socials && item.socials.length">
                <v-tooltip v-for="social in item.socials" :key="social.platform" location="top">
                  <template #activator="{ props }">
                    <v-btn
                      v-bind="props"
                      :href="social.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      icon
                      size="small"
                      variant="text"
                      :color="getSocialColor(social.platform)"
                      :aria-label="getSocialLabel(social.platform)"
                      class="social-btn"
                    >
                      <v-icon v-if="getSocialConfig(social.platform).icon" size="20">
                        {{ getSocialConfig(social.platform).icon }}
                      </v-icon>
                      <svg
                        v-else-if="getSocialConfig(social.platform).svgPath"
                        viewBox="0 0 24 24"
                        width="20"
                        height="20"
                        fill="currentColor"
                        class="d-block"
                        aria-hidden="true"
                      >
                        <path :d="getSocialConfig(social.platform).svgPath" />
                      </svg>
                    </v-btn>
                  </template>
                  <span>{{ getSocialLabel(social.platform) }}</span>
                </v-tooltip>
              </template>

              <v-btn
                :href="item.url"
                target="_blank"
                rel="noopener noreferrer"
                color="primary"
                variant="flat"
                size="small"
                append-icon="mdi-open-in-new"
                class="font-weight-bold"
              >
                {{ getActionBtnLabel(item) }}
              </v-btn>
            </div>
          </v-card-actions>
        </v-card>
      </v-col>
    </v-row>

    <!-- Empty Search Results State -->
    <v-card v-else elevation="1" class="pa-8 text-center rounded-lg bg-surface">
      <v-icon icon="mdi-link-off" size="64" color="medium-emphasis" class="mb-3"></v-icon>
      <div class="text-h6 font-weight-bold mb-1">{{ $t('reference.no_results_title') }}</div>
      <div class="text-body-2 text-medium-emphasis mb-4">
        {{ $t('reference.no_results_desc') }}
      </div>
      <v-btn
        color="primary"
        variant="tonal"
        size="small"
        prepend-icon="mdi-refresh"
        @click="resetFilters"
      >
        {{ $t('reference.reset_filters') }}
      </v-btn>
    </v-card>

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
.leading-tight {
  line-height: 1.35 !important;
}
.leading-normal {
  line-height: 1.4 !important;
}
.min-height-0 {
  min-height: 0 !important;
}
.social-btn {
  min-width: 32px !important;
  width: 32px !important;
  height: 32px !important;
}
</style>
