import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import * as profileService from '../services/profileService.js'
import { useAbsentsStore } from './absents.js'
import { useDocumentsStore } from './documents.js'

/**
 * Pinia Store for managing multi-profile state, active profile selection,
 * and triggering store updates upon profile swapping.
 */
export const useProfilesStore = defineStore('profiles', () => {
  const isInitialized = ref(false)
  const isLoading = ref(false)

  /** List of profile metadata objects [{ id, name, avatarColor, createdAt, updatedAt }] */
  const profilesList = ref([])

  /** Dictionary of profile data payloads keyed by profile ID */
  const profilesData = ref({})

  /** Startup migration error message, if legacy vault migration failed */
  const startupError = ref(null)

  /** Currently active profile ID */
  const activeProfileId = ref(profileService.DEFAULT_PROFILE_ID)

  /** Currently active profile metadata object */
  const activeProfile = computed(() => {
    const found = profilesList.value.find((p) => p.id === activeProfileId.value)
    if (found) {
      return { ...found }
    }
    return {
      id: profileService.DEFAULT_PROFILE_ID,
      name: profileService.DEFAULT_PROFILE_NAME,
      avatarColor: profileService.DEFAULT_PROFILE_COLOR,
    }
  })

  /**
   * Re-initializes connected reactive stores (absents, documents) after a profile swap.
   */
  async function reloadConnectedStores() {
    const absentsStore = useAbsentsStore()
    const documentsStore = useDocumentsStore()
    absentsStore.prepareReload()
    documentsStore.prepareReload()
    await absentsStore.initStore()
    await documentsStore.initStore()
  }

  /**
   * Refreshes cached profile metadata and inactive profilesData from IndexedDB
   * (e.g., after ZIP backup import).
   */
  async function refreshProfilesData() {
    try {
      const { activeId, metaList } = await profileService.initProfiles()
      activeProfileId.value = activeId
      profilesList.value = metaList.map((p) => ({ ...p }))
      profilesData.value = { ...(await profileService.getProfilesData()) }
    } catch (e) {
      console.error('profilesStore.refreshProfilesData error:', e)
    }
  }

  /**
   * Initializes profiles store state from IndexedDB, running one-time vault migration
   * and startup orphan sweep before loading post-migration profilesData.
   */
  async function initStore() {
    isLoading.value = true
    startupError.value = null
    try {
      const { activeId, metaList, migrationError } =
        await profileService.bootstrapProfilesAndVault()
      activeProfileId.value = activeId
      profilesList.value = metaList.map((p) => ({ ...p }))
      profilesData.value = { ...(await profileService.getProfilesData()) }
      if (migrationError) {
        startupError.value = migrationError.message || String(migrationError)
      }
      isInitialized.value = true
    } catch (e) {
      console.error('profilesStore.initStore error:', e)
      startupError.value = (e && e.message) || String(e)
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Switches active profile to target profile ID and reloads active stores.
   *
   * @param {string} targetProfileId
   * @returns {Promise<boolean>}
   */
  async function switchProfile(targetProfileId) {
    if (targetProfileId === activeProfileId.value) return true
    isLoading.value = true
    try {
      const success = await profileService.switchProfile(targetProfileId)
      if (success) {
        activeProfileId.value = targetProfileId
        const { metaList } = await profileService.initProfiles()
        profilesList.value = metaList.map((p) => ({ ...p }))
        profilesData.value = { ...(await profileService.getProfilesData()) }
        await reloadConnectedStores()
      }
      return success
    } catch (e) {
      console.error('profilesStore.switchProfile error:', e)
      return false
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Creates a new profile and automatically switches to it.
   *
   * @param {string} name
   * @param {string} [avatarColor]
   * @returns {Promise<Object|null>} Newly created profile metadata or null.
   */
  async function createProfile(name, avatarColor) {
    isLoading.value = true
    try {
      const newMeta = await profileService.createProfile(name, avatarColor)
      if (newMeta) {
        const { activeId, metaList } = await profileService.initProfiles()
        activeProfileId.value = activeId
        profilesList.value = metaList.map((p) => ({ ...p }))
        profilesData.value = { ...(await profileService.getProfilesData()) }
        await reloadConnectedStores()
      }
      return newMeta
    } catch (e) {
      console.error('profilesStore.createProfile error:', e)
      return null
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Renames / updates active or specified profile metadata.
   *
   * @param {string} profileId
   * @param {Object} updates - { name, avatarColor }
   */
  async function updateProfile(profileId, updates) {
    try {
      const updatedList = await profileService.updateProfileMeta(profileId, updates)
      profilesList.value = updatedList.map((p) => ({ ...p }))
    } catch (e) {
      console.error('profilesStore.updateProfile error:', e)
    }
  }

  /**
   * Deletes a profile by ID.
   *
   * @param {string} profileId
   * @returns {Promise<boolean>}
   */
  async function deleteProfile(profileId) {
    isLoading.value = true
    try {
      const { success, newActiveId } = await profileService.deleteProfile(profileId)
      if (success) {
        const { activeId, metaList } = await profileService.initProfiles()
        activeProfileId.value = activeId
        profilesList.value = metaList
        profilesData.value = { ...(await profileService.getProfilesData()) }
        await reloadConnectedStores()
      }
      return success
    } catch (e) {
      console.error('profilesStore.deleteProfile error:', e)
      return false
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Duplicates a profile by ID.
   *
   * @param {string} profileId
   * @returns {Promise<Object|null>}
   */
  async function duplicateProfile(profileId) {
    isLoading.value = true
    try {
      const newMeta = await profileService.duplicateProfile(profileId)
      if (newMeta) {
        const { activeId, metaList } = await profileService.initProfiles()
        activeProfileId.value = activeId
        profilesList.value = metaList
        profilesData.value = { ...(await profileService.getProfilesData()) }
        await reloadConnectedStores()
      }
      return newMeta
    } catch (e) {
      console.error('profilesStore.duplicateProfile error:', e)
      return null
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Sets the exact list of other profiles that should share an absence record (adding or clearing).
   *
   * @param {Object} record - Absence record to share.
   * @param {string|Array<string>} targetProfileIds - Target profile ID or list of IDs.
   * @returns {Promise<{ success: boolean, count: number }>}
   */
  async function syncSharedAbsenceProfiles(record, targetProfileIds) {
    try {
      const result = await profileService.syncSharedAbsenceProfiles(record, targetProfileIds)
      profilesData.value = { ...(await profileService.getProfilesData()) }
      return result
    } catch (e) {
      console.error('profilesStore.syncSharedAbsenceProfiles error:', e)
      return { success: false, count: 0 }
    }
  }

  /**
   * Copies an absence record to one or more target profiles, preserving its ID and data integrity.
   *
   * @param {Object} record - Absence record to copy.
   * @param {string|Array<string>} targetProfileIds - Target profile ID or list of IDs.
   * @returns {Promise<{ success: boolean, count: number }>}
   */
  async function copyAbsenceToProfiles(record, targetProfileIds) {
    return syncSharedAbsenceProfiles(record, targetProfileIds)
  }

  /**
   * Copies an absence record to a single target profile.
   *
   * @param {Object} record - Absence record to copy.
   * @param {string} targetProfileId - Target profile ID.
   * @returns {Promise<{ success: boolean, count: number }>}
   */
  async function copyAbsenceToProfile(record, targetProfileId) {
    return syncSharedAbsenceProfiles(record, [targetProfileId])
  }

  /**
   * Synchronizes an updated absence record across all other profiles where the record exists by ID.
   *
   * @param {Object} record - Updated absence record.
   * @returns {Promise<{ success: boolean, updatedCount: number, updatedProfiles: Array<string> }>}
   */
  async function syncUpdatedAbsenceAcrossProfiles(record) {
    try {
      const result = await profileService.syncUpdatedAbsenceAcrossProfiles(record)
      profilesData.value = { ...(await profileService.getProfilesData()) }
      return result
    } catch (e) {
      console.error('profilesStore.syncUpdatedAbsenceAcrossProfiles error:', e)
      return { success: false, updatedCount: 0, updatedProfiles: [] }
    }
  }

  /**
   * Builds a lookup map of itemId -> Array<ProfileMeta> across inactive profiles.
   *
   * @param {Function} extractItems - `(profilePayload) => Array<{ id: string }>|undefined`.
   * @returns {Map<string, Array<Object>>}
   */
  function buildSharedProfilesMap(extractItems) {
    const map = new Map()
    const activeId = activeProfileId.value
    for (const profile of profilesList.value) {
      if (profile.id === activeId) continue
      const items = extractItems(profilesData.value[profile.id])
      if (Array.isArray(items)) {
        const seenForProfile = new Set()
        for (const item of items) {
          if (item && item.id && !seenForProfile.has(item.id)) {
            seenForProfile.add(item.id)
            let list = map.get(item.id)
            if (!list) {
              list = []
              map.set(item.id, list)
            }
            list.push({ ...profile })
          }
        }
      }
    }
    return map
  }

  /** Precomputed lookup map of absenceId -> Array<ProfileMeta> for other profiles */
  const sharedAbsenceProfilesMap = computed(() =>
    buildSharedProfilesMap((data) => data && data.absences),
  )

  /**
   * Returns a list of other profiles (excluding active profile) that contain an absence record with the given ID.
   *
   * @param {string} absenceId - Absence record unique ID.
   * @returns {Array<Object>} List of profile metadata objects sharing the absence journey.
   */
  function getProfilesSharingAbsence(absenceId) {
    if (!absenceId) return []
    const matching = sharedAbsenceProfilesMap.value.get(absenceId)
    return matching ? matching.map((p) => ({ ...p })) : []
  }

  /**
   * One-way cross-profile document sharing: adds a metadata reference to `fileEntry.id`
   * into each selected target profile that does not already hold it.
   *
   * @param {Object} fileEntry - Source vault file metadata entry.
   * @param {string|Array<string>} targetProfileIds - Target profile ID or list of IDs.
   * @returns {Promise<{ success: boolean, addedCount: number, skippedExistingCount: number, renamedTargets: Array<{ profileId: string, name: string }> }>}
   */
  async function shareDocumentToProfiles(fileEntry, targetProfileIds) {
    try {
      const result = await profileService.shareDocumentToProfiles(fileEntry, targetProfileIds)
      profilesData.value = { ...(await profileService.getProfilesData()) }
      return result
    } catch (e) {
      console.error('profilesStore.shareDocumentToProfiles error:', e)
      return { success: false, addedCount: 0, skippedExistingCount: 0, renamedTargets: [] }
    }
  }

  /** Precomputed lookup map of fileId -> Array<ProfileMeta> for other profiles */
  const sharedDocumentProfilesMap = computed(() =>
    buildSharedProfilesMap((data) => data && data.documents && data.documents.vaultFiles),
  )

  /**
   * Returns a list of other profiles (excluding active profile) that hold a document with the given blob ID.
   *
   * @param {string} fileId - Canonical blob ID.
   * @returns {Array<Object>}
   */
  function getProfilesSharingDocument(fileId) {
    if (!fileId) return []
    const matching = sharedDocumentProfilesMap.value.get(fileId)
    return matching ? matching.map((p) => ({ ...p })) : []
  }

  return {
    isInitialized,
    isLoading,
    startupError,
    profilesList,
    profilesData,
    activeProfileId,
    activeProfile,
    initStore,
    refreshProfilesData,
    switchProfile,
    createProfile,
    updateProfile,
    deleteProfile,
    duplicateProfile,
    syncSharedAbsenceProfiles,
    copyAbsenceToProfiles,
    copyAbsenceToProfile,
    syncUpdatedAbsenceAcrossProfiles,
    getProfilesSharingAbsence,
    shareDocumentToProfiles,
    getProfilesSharingDocument,
  }
})
