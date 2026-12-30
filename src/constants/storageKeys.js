/**
 * Shared IndexedDB `app_state` storage key constants.
 * Centralizes keys here so profileService, vaultService, and Pinia stores avoid duplication
 * and circular imports.
 */

/** Active profile ID key */
export const ACTIVE_PROFILE_KEY = 'bno_active_profile_id'

/** Array of profile metadata objects */
export const PROFILES_META_KEY = 'bno_profiles_meta'

/** Dictionary mapping inactive profile ID -> profile data payload */
export const PROFILES_DATA_KEY = 'bno_profiles_data'

/** Active profile document & vault metadata payload key */
export const DOCUMENTS_STORAGE_KEY = 'bno_tracker_documents_v1'

/** Sentinel marking completion of one-time legacy flat-vault migration */
export const VAULT_MIGRATED_KEY = 'bno_vault_migrated_v1'
