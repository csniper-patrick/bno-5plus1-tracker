import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import enLocale from '../src/locales/en.js'
import zhLocale from '../src/locales/zh-HK.js'
import { SOCIAL_PLATFORM_CONFIG, getSocialPlatformConfig } from '../src/constants/social.js'
import { REFERENCE_LINKS, REFERENCE_CATEGORIES } from '../src/constants/references.js'

describe('Reference Guidance Resources Data Integrity', () => {
  const enLinks = enLocale.reference.links
  const zhLinks = zhLocale.reference.links

  it('should define reference links in references.js, en.js, and zh-HK.js', () => {
    assert.ok(
      REFERENCE_LINKS.length >= 40,
      'Should have at least 40 reference links in src/constants/references.js',
    )
    assert.ok(Object.keys(enLinks).length >= 40, 'Should have at least 40 reference links in EN')
    assert.ok(Object.keys(zhLinks).length >= 40, 'Should have at least 40 reference links in ZH')
    assert.strictEqual(
      Object.keys(enLinks).length,
      Object.keys(zhLinks).length,
      'EN and ZH-HK must have identical reference links count',
    )
    assert.strictEqual(
      REFERENCE_LINKS.length,
      Object.keys(enLinks).length,
      'references.js and EN locale must have identical reference links count',
    )
  })

  it('should have 1-to-1 matching keys between references.js and locale definitions', () => {
    const enKeys = Object.keys(enLinks)
    const zhKeys = Object.keys(zhLinks)
    const seenIds = new Set()
    const seenKeys = new Set()

    for (const link of REFERENCE_LINKS) {
      assert.ok(link.id, 'Every link object in references.js must have a non-empty id')
      assert.strictEqual(
        seenIds.has(link.id),
        false,
        `Duplicate reference link ID "${link.id}" in references.js`,
      )
      seenIds.add(link.id)

      const key = link.id.replace(/-/g, '_')
      assert.strictEqual(
        seenKeys.has(key),
        false,
        `Duplicate normalized key "${key}" for link "${link.id}" in references.js`,
      )
      seenKeys.add(key)

      assert.ok(
        enKeys.includes(key),
        `Missing EN translation for reference link ID: "${link.id}" (expected key: "${key}")`,
      )
      assert.ok(
        zhKeys.includes(key),
        `Missing ZH-HK translation for reference link ID: "${link.id}" (expected key: "${key}")`,
      )
    }

    for (const key of enKeys) {
      assert.ok(seenKeys.has(key), `Key "${key}" present in EN locale but missing in references.js`)
      assert.ok(
        zhKeys.includes(key),
        `Key "${key}" present in EN locale but missing in ZH-HK locale`,
      )
    }

    for (const key of zhKeys) {
      assert.ok(
        enKeys.includes(key),
        `Key "${key}" present in ZH-HK locale but missing in EN locale`,
      )
    }
  })

  it('should ensure each reference link has valid categories, no redundant text fields, and complete translations', () => {
    const redundantFields = ['title', 'badge', 'description', 'highlights']

    for (const link of REFERENCE_LINKS) {
      assert.ok(
        link.category && REFERENCE_CATEGORIES.includes(link.category),
        `Invalid or missing category "${link.category}" for link "${link.id}" in references.js`,
      )
      for (const field of redundantFields) {
        assert.strictEqual(
          field in link,
          false,
          `Link "${link.id}" in references.js should not duplicate "${field}" (belongs in locales)`,
        )
      }
    }

    for (const [key, item] of Object.entries(enLinks)) {
      const zhItem = zhLinks[key]
      assert.ok(zhItem, `Missing ZH-HK translation entry for "${key}"`)

      assert.strictEqual(
        'category' in item,
        false,
        `EN locale link "${key}" should not define unused "category" field`,
      )
      assert.strictEqual(
        'category' in zhItem,
        false,
        `ZH-HK locale link "${key}" should not define unused "category" field`,
      )

      assert.ok(item.title && item.title.trim().length > 5, `EN Title for ${key} is too short`)
      assert.ok(zhItem.title && zhItem.title.trim().length > 3, `ZH Title for ${key} is too short`)

      assert.ok(item.badge && item.badge.trim().length > 1, `EN Badge for ${key} is missing`)
      assert.ok(zhItem.badge && zhItem.badge.trim().length > 1, `ZH Badge for ${key} is missing`)

      assert.ok(
        item.description && item.description.trim().length > 20,
        `EN Description for ${key} is too short or missing`,
      )
      assert.ok(
        zhItem.description && zhItem.description.trim().length > 15,
        `ZH Description for ${key} is too short or missing`,
      )

      assert.ok(
        Array.isArray(item.highlights) && item.highlights.length >= 3,
        `EN Highlights for ${key} should have at least 3 items`,
      )
      assert.ok(
        Array.isArray(zhItem.highlights) && zhItem.highlights.length >= 3,
        `ZH Highlights for ${key} should have at least 3 items`,
      )
      assert.strictEqual(
        item.highlights.length,
        zhItem.highlights.length,
        `Highlights count mismatch for ${key} between EN (${item.highlights.length}) and ZH (${zhItem.highlights.length})`,
      )
    }
  })

  it('should ensure all URLs in references.js are well-formed HTTPS URLs without whitespace', () => {
    for (const link of REFERENCE_LINKS) {
      assert.ok(link.url, `Link "${link.id}" is missing a url`)
      assert.ok(link.url.startsWith('https://'), `URL "${link.url}" must start with https://`)
      assert.strictEqual(link.url.includes(' '), false, `URL "${link.url}" must not contain spaces`)
    }
    assert.ok(REFERENCE_LINKS.length >= 40, 'Should have validated at least 40 URLs')
  })

  it('should ensure non-government organizations define valid social media channels', () => {
    const allowedPlatforms = Object.keys(SOCIAL_PLATFORM_CONFIG)
    let totalSocials = 0

    for (const link of REFERENCE_LINKS) {
      if (!Array.isArray(link.socials)) continue
      for (const social of link.socials) {
        assert.ok(social.platform, `Social entry missing platform in ${link.id}`)
        assert.ok(social.url, `Social entry missing url in ${link.id}`)
        totalSocials++

        assert.ok(
          allowedPlatforms.includes(social.platform),
          `Unknown social platform "${social.platform}" in references.js`,
        )
        assert.ok(
          social.url.startsWith('https://'),
          `Social media URL "${social.url}" must start with https://`,
        )
        assert.strictEqual(
          social.url.includes(' '),
          false,
          `Social media URL "${social.url}" must not contain spaces`,
        )
      }
    }

    assert.ok(totalSocials >= 15, `Expected at least 15 social links, found ${totalSocials}`)
  })

  it('should validate SOCIAL_PLATFORM_CONFIG data structure and theme colors', () => {
    const platforms = Object.keys(SOCIAL_PLATFORM_CONFIG)
    assert.ok(platforms.length >= 7, 'Should configure at least 7 social platforms')

    for (const [platform, config] of Object.entries(SOCIAL_PLATFORM_CONFIG)) {
      assert.ok(config.label && config.label.trim().length > 0, `Label missing for ${platform}`)
      assert.ok(
        (config.icon && config.icon.startsWith('mdi-')) ||
          (config.svgPath && config.svgPath.startsWith('M')),
        `Platform ${platform} must define a valid MDI icon or SVG path`,
      )
      if (config.colorLight) {
        assert.match(
          config.colorLight,
          /^#[0-9A-Fa-f]{6}$/,
          `Invalid colorLight hex for ${platform}`,
        )
      }
      if (config.colorDark) {
        assert.match(config.colorDark, /^#[0-9A-Fa-f]{6}$/, `Invalid colorDark hex for ${platform}`)
      }
    }

    const fallback = getSocialPlatformConfig('non_existent_platform')
    assert.strictEqual(fallback.label, 'non_existent_platform')
    assert.strictEqual(fallback.icon, 'mdi-open-in-new')
  })
})
