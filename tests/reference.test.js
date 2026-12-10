import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import enLocale from '../src/locales/en.js'
import zhLocale from '../src/locales/zh-HK.js'
import { SOCIAL_PLATFORM_CONFIG, getSocialPlatformConfig } from '../src/constants/social.js'

/**
 * Extracts raw object source blocks from the `links: [...]` array in ReferenceView.vue,
 * avoiding full-file regex scans or code evaluation.
 */
function parseReferenceLinks(sfcContent) {
  const linksKeyMatch = /\blinks\s*:\s*\[/.exec(sfcContent)
  assert.ok(linksKeyMatch, 'Could not locate links array in ReferenceView.vue')

  const arrayStart = linksKeyMatch.index + linksKeyMatch[0].length
  let depth = 1
  let quote = null
  let escaped = false
  let inLineComment = false
  let inBlockComment = false
  let objectStart = -1
  const blocks = []

  for (let i = arrayStart; i < sfcContent.length && depth > 0; i++) {
    const ch = sfcContent[i]
    const next = sfcContent[i + 1]

    if (inLineComment) {
      if (ch === '\n') inLineComment = false
      continue
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false
        i++
      }
      continue
    }
    if (quote) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === '/' && next === '/') {
      inLineComment = true
      i++
      continue
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true
      i++
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '[' || ch === '{') {
      if (ch === '{' && depth === 1) {
        objectStart = i
      }
      depth++
    } else if (ch === ']' || ch === '}') {
      depth--
      if (ch === '}' && depth === 1 && objectStart !== -1) {
        blocks.push(sfcContent.slice(objectStart, i + 1))
        objectStart = -1
      }
    }
  }

  assert.strictEqual(depth, 0, 'Unbalanced brackets while parsing links array in ReferenceView.vue')

  return blocks.map((block) => {
    const bodyWithoutSocials = block.replace(/socials\s*:\s*\[[\s\S]*?\]/, '')
    const idMatch = /\bid\s*:\s*['"]([^'"]+)['"]/.exec(bodyWithoutSocials)
    const categoryMatch = /\bcategory\s*:\s*['"]([^'"]+)['"]/.exec(bodyWithoutSocials)
    const urlMatch =
      /\burl\s*:\s*(?:import\.meta\.env\.VITE_CI_PROJECT_URL\s*\|\|\s*)?['"]([^'"]+)['"]/.exec(
        bodyWithoutSocials,
      )
    const socialsMatch = /\bsocials\s*:\s*\[([\s\S]*?)\]/.exec(block)

    return {
      id: idMatch ? idMatch[1] : null,
      category: categoryMatch ? categoryMatch[1] : null,
      url: urlMatch ? urlMatch[1] : null,
      socialsBlock: socialsMatch ? socialsMatch[1] : null,
      bodyWithoutSocials,
    }
  })
}

describe('Reference Guidance Resources Data Integrity', () => {
  const allowedCategories = [
    'Visa Extension',
    'BNO Settlement',
    'Policy & Guidance',
    'Tax & Residence',
    'Living & Rights',
    'Qualifications & Tests',
    'Citizenship',
    'Travel & Entry',
    'Tools & Source',
  ]

  const refViewContent = fs.readFileSync(
    path.join(process.cwd(), 'src/views/ReferenceView.vue'),
    'utf8',
  )
  const viewLinks = parseReferenceLinks(refViewContent)

  const enLinks = enLocale.reference.links
  const zhLinks = zhLocale.reference.links

  it('should define reference links in ReferenceView.vue, en.js, and zh-HK.js', () => {
    assert.ok(
      viewLinks.length >= 40,
      'Should have at least 40 reference links in ReferenceView.vue',
    )
    assert.ok(Object.keys(enLinks).length >= 40, 'Should have at least 40 reference links in EN')
    assert.ok(Object.keys(zhLinks).length >= 40, 'Should have at least 40 reference links in ZH')
    assert.strictEqual(
      Object.keys(enLinks).length,
      Object.keys(zhLinks).length,
      'EN and ZH-HK must have identical reference links count',
    )
    assert.strictEqual(
      viewLinks.length,
      Object.keys(enLinks).length,
      'ReferenceView.vue and EN locale must have identical reference links count',
    )
  })

  it('should have 1-to-1 matching keys between ReferenceView.vue and locale definitions', () => {
    const enKeys = Object.keys(enLinks)
    const zhKeys = Object.keys(zhLinks)
    const seenIds = new Set()
    const seenKeys = new Set()

    for (const link of viewLinks) {
      assert.ok(link.id, 'Every link object in ReferenceView.vue must have a non-empty id')
      assert.strictEqual(
        seenIds.has(link.id),
        false,
        `Duplicate reference link ID "${link.id}" in ReferenceView.vue`,
      )
      seenIds.add(link.id)

      const key = link.id.replace(/-/g, '_')
      assert.strictEqual(
        seenKeys.has(key),
        false,
        `Duplicate normalized key "${key}" for link "${link.id}" in ReferenceView.vue`,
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
      assert.ok(
        seenKeys.has(key),
        `Key "${key}" present in EN locale but missing in ReferenceView.vue`,
      )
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

    for (const link of viewLinks) {
      assert.ok(
        link.category && allowedCategories.includes(link.category),
        `Invalid or missing category "${link.category}" for link "${link.id}" in ReferenceView.vue`,
      )
      for (const field of redundantFields) {
        assert.strictEqual(
          new RegExp(`\\b${field}\\s*:`).test(link.bodyWithoutSocials),
          false,
          `Link "${link.id}" in ReferenceView.vue should not duplicate "${field}" (belongs in locales)`,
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

  it('should ensure all URLs in ReferenceView are well-formed HTTPS URLs without whitespace', () => {
    for (const link of viewLinks) {
      assert.ok(link.url, `Link "${link.id}" is missing a url`)
      assert.ok(link.url.startsWith('https://'), `URL "${link.url}" must start with https://`)
      assert.strictEqual(link.url.includes(' '), false, `URL "${link.url}" must not contain spaces`)
    }
    assert.ok(viewLinks.length >= 40, 'Should have validated at least 40 URLs')
  })

  it('should ensure non-government organizations define valid social media channels', () => {
    const allowedPlatforms = Object.keys(SOCIAL_PLATFORM_CONFIG)
    let totalSocials = 0

    for (const link of viewLinks) {
      if (!link.socialsBlock) continue
      const entryRegex = /{([\s\S]*?)}/g
      let entryMatch
      while ((entryMatch = entryRegex.exec(link.socialsBlock)) !== null) {
        const entryStr = entryMatch[1]
        const platformMatch = entryStr.match(/platform:\s*['"]([^'"]+)['"]/)
        const urlMatch = entryStr.match(/url:\s*['"]([^'"]+)['"]/)

        assert.ok(platformMatch, `Social entry missing platform in ${link.id}: ${entryStr}`)
        assert.ok(urlMatch, `Social entry missing url in ${link.id}: ${entryStr}`)

        const platform = platformMatch[1]
        const url = urlMatch[1]
        totalSocials++

        assert.ok(
          allowedPlatforms.includes(platform),
          `Unknown social platform "${platform}" in ReferenceView.vue`,
        )
        assert.ok(url.startsWith('https://'), `Social media URL "${url}" must start with https://`)
        assert.strictEqual(
          url.includes(' '),
          false,
          `Social media URL "${url}" must not contain spaces`,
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
