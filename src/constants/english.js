/**
 * Centralized English language requirement constants, GOV.UK SELT provider/test
 * catalogs, normalization helpers, and B1/B2 cutoff evaluation utilities.
 *
 * Provisional B2 effective date ('2028-03-01') reflects UK Parliament Written
 * Answer UIN 48899 (10 December 2026): B2 expected in March 2027 Immigration
 * Rules changes taking effect after a 12-month notice period.
 */

export const B2_EFFECTIVE_DATE = '2028-03-01'

export const ENGLISH_LEVELS = Object.freeze(['B1', 'B2'])

export const ENGLISH_LEVEL_RANK = Object.freeze({
  B1: 1,
  B2: 2,
})

export const ENGLISH_QUALIFICATION_TYPES = Object.freeze([
  'selt',
  'uk_degree',
  'enic_statement',
  'uk_school',
  'previous_visa',
  'exempt',
])

export const LEGACY_ENGLISH_TYPE_MAP = Object.freeze({
  b1_selt: 'selt',
})

export const LEVEL_SENSITIVE_ENGLISH_TYPES = Object.freeze([
  'selt',
  'enic_statement',
  'previous_visa',
])

export const QUALIFICATION_STATUSES = Object.freeze(['not_started', 'scheduled', 'passed'])

const LEGACY_PROVIDER_MAP = Object.freeze({
  'Pearson (PTE Academic UKVI)': {
    provider: 'Pearson',
    defaultTestName: 'PTE Academic UKVI (4 skills)',
  },
})

/**
 * Approved UKVI Secure English Language Test (SELT) providers and exams by CEFR level.
 */
export const SELT_PROVIDER_CATALOG = Object.freeze([
  {
    id: 'Trinity College London',
    location: 'uk_only',
    tests: {
      B1: ['GESE Grade 5 (Speaking & Listening)', 'ISE I (4 skills)'],
      B2: ['ISE II (4 skills)', 'GESE Grade 7–9 (Speaking & Listening)'],
    },
  },
  {
    id: 'IELTS SELT Consortium',
    location: 'uk_and_overseas',
    tests: {
      B1: ['IELTS Life Skills B1 (Speaking & Listening)', 'IELTS for UKVI (4 skills)'],
      B2: ['IELTS for UKVI (4 skills)'],
    },
  },
  {
    id: 'LanguageCert',
    location: 'uk_and_overseas',
    tests: {
      B1: [
        'LanguageCert International ESOL SELT B1 (Speaking & Listening)',
        'LanguageCert International ESOL SELT B1 (4 skills)',
        'LanguageCert Academic / General SELT',
      ],
      B2: [
        'LanguageCert International ESOL SELT B2 (4 skills)',
        'LanguageCert Academic / General SELT',
      ],
    },
  },
  {
    id: 'Pearson',
    location: 'uk_and_overseas',
    tests: {
      B1: ['PTE Home B1 (Speaking & Listening)', 'PTE Academic UKVI (4 skills)'],
      B2: ['PTE Academic UKVI (4 skills)'],
    },
  },
  {
    id: 'PSI Services (UKVI)',
    location: 'overseas_only',
    tests: {
      B1: [
        'Skills for English UKVI B1 (Speaking & Listening)',
        'Skills for English UKVI B1 (4 skills)',
      ],
      B2: ['Skills for English UKVI B2 (4 skills)'],
    },
  },
  {
    id: 'Other',
    location: 'any',
    tests: {
      B1: ['Other'],
      B2: ['Other'],
    },
  },
])

/**
 * Returns catalog entry for a SELT provider ID, falling back to 'Other'.
 * @param {string} providerId
 * @returns {object}
 */
export function getSeltProviderInfo(providerId) {
  return (
    SELT_PROVIDER_CATALOG.find((entry) => entry.id === providerId) ||
    SELT_PROVIDER_CATALOG[SELT_PROVIDER_CATALOG.length - 1]
  )
}

/**
 * Returns approved SELT exam options for a given provider and CEFR level,
 * always including an 'Other' fallback option.
 * @param {string} providerId
 * @param {'B1'|'B2'} [level='B1']
 * @returns {string[]}
 */
export function getSeltTestOptions(providerId, level = 'B1') {
  const safeLevel = ENGLISH_LEVELS.includes(level) ? level : 'B1'
  const info = getSeltProviderInfo(providerId)
  const tests = [...(info.tests[safeLevel] || [])]
  if (!tests.includes('Other')) {
    tests.push('Other')
  }
  return tests
}

/**
 * Creates a default English qualification record initialized for the given level.
 * @param {'B1'|'B2'} [level='B1']
 * @returns {object}
 */
export function getDefaultEnglishTest(level = 'B1') {
  const safeLevel = ENGLISH_LEVELS.includes(level) ? level : 'B1'
  const defaultProvider = 'Trinity College London'
  const defaultTests = getSeltTestOptions(defaultProvider, safeLevel)
  return {
    type: 'selt',
    level: safeLevel,
    provider: defaultProvider,
    testName: defaultTests[0] || '',
    status: 'not_started',
    referenceNo: '',
    testDate: '',
    notes: '',
  }
}

/**
 * Returns true when testName belongs exclusively to the opposite CEFR level's
 * catalog options for the given provider (preserving shared exams and custom strings).
 * @param {string} providerId
 * @param {'B1'|'B2'} [level='B1']
 * @param {string} [testName='']
 * @returns {boolean}
 */
function isOppositeLevelCatalogTest(providerId, level = 'B1', testName = '') {
  if (!testName || testName === 'Other') return false
  const safeLevel = ENGLISH_LEVELS.includes(level) ? level : 'B1'
  const oppositeLevel = safeLevel === 'B2' ? 'B1' : 'B2'
  const info = getSeltProviderInfo(providerId)
  if ((info.tests[safeLevel] || []).includes(testName)) {
    return false
  }
  return (info.tests[oppositeLevel] || []).includes(testName)
}

/**
 * Normalizes and migrates an English qualification record (including legacy 'b1_selt'
 * and 'Pearson (PTE Academic UKVI)' values) into the canonical v2 shape.
 * @param {object} raw
 * @param {'B1'|'B2'} [defaultLevel='B1']
 * @returns {object}
 */
export function normalizeEnglishTestRecord(raw, defaultLevel = 'B1') {
  const fallbackLevel = ENGLISH_LEVELS.includes(defaultLevel) ? defaultLevel : 'B1'
  if (!raw || typeof raw !== 'object') {
    return getDefaultEnglishTest(fallbackLevel)
  }

  const mappedType = LEGACY_ENGLISH_TYPE_MAP[raw.type] || raw.type
  const type = ENGLISH_QUALIFICATION_TYPES.includes(mappedType) ? mappedType : 'selt'

  const status = QUALIFICATION_STATUSES.includes(raw.status) ? raw.status : 'not_started'

  const levelOmitted = !ENGLISH_LEVELS.includes(raw.level)
  let level = fallbackLevel
  if (!levelOmitted) {
    level = raw.level
  } else if (status === 'passed' || status === 'scheduled') {
    level = 'B1'
  }

  let provider = typeof raw.provider === 'string' ? raw.provider : ''
  let testName = typeof raw.testName === 'string' ? raw.testName : ''

  if (LEGACY_PROVIDER_MAP[provider]) {
    const legacy = LEGACY_PROVIDER_MAP[provider]
    provider = legacy.provider
    if (!testName) {
      testName = legacy.defaultTestName
    }
  }

  if (type === 'selt') {
    if (!provider) {
      provider = 'Trinity College London'
    }
    if (
      !testName ||
      ((levelOmitted || status === 'not_started') &&
        isOppositeLevelCatalogTest(provider, level, testName))
    ) {
      testName = resolveSeltTestName(provider, level, testName)
    }
  }

  return {
    type,
    level,
    provider,
    testName,
    status,
    referenceNo: typeof raw.referenceNo === 'string' ? raw.referenceNo : '',
    testDate: typeof raw.testDate === 'string' ? raw.testDate : '',
    notes: typeof raw.notes === 'string' ? raw.notes : '',
  }
}

/**
 * Computes required English CEFR level and transition-window metadata from ILR dates.
 * Uses ilrApprovedDate if set, otherwise earliestApplicationDate, defaulting to B1
 * when no date is configured.
 * @param {object} [params]
 * @param {string} [params.ilrApprovedDate='']
 * @param {string} [params.earliestApplicationDate='']
 * @param {string} [params.targetDate='']
 * @returns {{ requiredLevel: 'B1'|'B2', referenceDate: string, source: 'ilr_approved'|'earliest_application'|'default', isTransitionWindow: boolean, effectiveDate: string }}
 */
export function getRequiredEnglishLevelInfo({
  ilrApprovedDate = '',
  earliestApplicationDate = '',
  targetDate = '',
} = {}) {
  const referenceDate = ilrApprovedDate || earliestApplicationDate || ''
  const source = ilrApprovedDate
    ? 'ilr_approved'
    : earliestApplicationDate
      ? 'earliest_application'
      : 'default'
  const requiredLevel = referenceDate && referenceDate >= B2_EFFECTIVE_DATE ? 'B2' : 'B1'
  const isTransitionWindow =
    !ilrApprovedDate &&
    Boolean(earliestApplicationDate) &&
    earliestApplicationDate < B2_EFFECTIVE_DATE &&
    Boolean(targetDate) &&
    targetDate >= B2_EFFECTIVE_DATE

  return {
    requiredLevel,
    referenceDate,
    source,
    isTransitionWindow,
    effectiveDate: B2_EFFECTIVE_DATE,
  }
}

/**
 * Returns true when a qualification level is lower than requiredLevel
 * for level-sensitive pathways (SELT, Ecctis, or previous visa).
 * @param {object} englishTest
 * @param {'B1'|'B2'} [requiredLevel='B1']
 * @returns {boolean}
 */
export function isEnglishLevelMismatch(englishTest, requiredLevel = 'B1') {
  if (!englishTest || typeof englishTest !== 'object') return false
  if (!LEVEL_SENSITIVE_ENGLISH_TYPES.includes(englishTest.type)) return false

  const recordRank = ENGLISH_LEVEL_RANK[englishTest.level || 'B1'] || 1
  const requiredRank = ENGLISH_LEVEL_RANK[requiredLevel] || 1
  return recordRank < requiredRank
}

/**
 * Returns true when the applicant's English qualification satisfies requiredLevel.
 * @param {object} englishTest
 * @param {'B1'|'B2'} [requiredLevel='B1']
 * @returns {boolean}
 */
export function isEnglishRequirementMet(englishTest, requiredLevel = 'B1') {
  if (!englishTest || typeof englishTest !== 'object') return false
  if (englishTest.type === 'exempt') return true
  if (englishTest.status !== 'passed') return false

  return !isEnglishLevelMismatch(englishTest, requiredLevel)
}

/**
 * Resolves a valid SELT exam name for the given provider and CEFR level,
 * preserving currentTestName if still valid or falling back to the first option.
 * @param {string} providerId
 * @param {'B1'|'B2'} [level='B1']
 * @param {string} [currentTestName='']
 * @returns {string}
 */
export function resolveSeltTestName(providerId, level = 'B1', currentTestName = '') {
  const options = getSeltTestOptions(providerId, level)
  if (currentTestName && options.includes(currentTestName)) {
    return currentTestName
  }
  return options[0] || ''
}

/**
 * Synchronizes a not_started English qualification record with requiredLevel,
 * preserving any scheduled or passed record untouched.
 * @param {object} englishTest
 * @param {'B1'|'B2'} requiredLevel
 * @returns {object}
 */
export function syncEnglishTestToRequiredLevel(englishTest, requiredLevel) {
  if (!englishTest || englishTest.status !== 'not_started' || englishTest.level === requiredLevel) {
    return englishTest
  }
  const next = { ...englishTest, level: requiredLevel }
  if (next.type === 'selt' && next.provider) {
    next.testName = resolveSeltTestName(next.provider, requiredLevel, next.testName)
  }
  return next
}

/**
 * Applies a partial or full English qualification update onto current state,
 * enforcing required-level syncing when not_started and SELT testName resolution.
 * @param {object} current
 * @param {object} payload
 * @param {'B1'|'B2'} [requiredLevel='B1']
 * @returns {object}
 */
export function applyEnglishTestPatch(current, payload, requiredLevel = 'B1') {
  const base = normalizeEnglishTestRecord(current, requiredLevel)
  const patch = payload && typeof payload === 'object' ? payload : {}
  const merged = { ...base, ...patch }
  let normalized = normalizeEnglishTestRecord(merged, requiredLevel)

  const switchedType = Boolean(patch.type && patch.type !== base.type)
  const resetToNotStarted = Boolean(patch.status === 'not_started' && base.status !== 'not_started')
  const changedLevel = Boolean(patch.level && patch.level !== base.level)
  const changedProvider = Boolean(patch.provider !== undefined && patch.provider !== base.provider)

  if (
    (switchedType || resetToNotStarted) &&
    patch.level === undefined &&
    normalized.status === 'not_started' &&
    LEVEL_SENSITIVE_ENGLISH_TYPES.includes(normalized.type)
  ) {
    normalized = syncEnglishTestToRequiredLevel(normalized, requiredLevel)
  }

  if (normalized.type === 'selt' && patch.testName === undefined) {
    if (changedProvider) {
      normalized = {
        ...normalized,
        testName: resolveSeltTestName(normalized.provider, normalized.level),
      }
    } else if (changedLevel || switchedType) {
      normalized = {
        ...normalized,
        testName: resolveSeltTestName(normalized.provider, normalized.level, normalized.testName),
      }
    }
  }

  return normalized
}

/**
 * Computes semantic badge color and i18n key/params for English requirement status.
 * @param {object} englishTest
 * @param {boolean} isLevelMismatch
 * @param {'B1'|'B2'} [requiredLevel='B1']
 * @returns {{ color: string, textKey: string, params: object }}
 */
export function getEnglishDisplayStatus(englishTest, isLevelMismatch, requiredLevel = 'B1') {
  if (isLevelMismatch) {
    return {
      color: 'warning',
      textKey: 'document.status_upgrade_required',
      params: { level: requiredLevel },
    }
  }
  if (englishTest && englishTest.type === 'exempt') {
    return {
      color: 'success',
      textKey: 'document.type_exempt',
      params: {},
    }
  }
  switch (englishTest && englishTest.status) {
    case 'passed':
      return { color: 'success', textKey: 'document.status_passed', params: {} }
    case 'scheduled':
      return { color: 'info', textKey: 'document.status_scheduled', params: {} }
    case 'not_started':
    default:
      return { color: 'grey', textKey: 'document.status_not_started', params: {} }
  }
}
