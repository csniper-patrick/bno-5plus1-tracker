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

/** Active profile absence records list key */
export const ABSENCES_STORAGE_KEY = 'bno_absences'

/** Active profile BNO visa start date key */
export const VISA_START_DATE_KEY = 'bno_visa_start_date'

/** Active profile BNO visa expiry date key */
export const VISA_EXPIRY_DATE_KEY = 'bno_visa_expire_date'

/** Active profile UK arrival date key */
export const UK_ARRIVAL_DATE_KEY = 'bno_uk_arrival_date'

/** Active profile ILR approved date key */
export const ILR_APPROVED_DATE_KEY = 'bno_ilr_approved_date'
