import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { resolve } from 'node:path'
import { pwaWorkboxConfig } from '../src/constants/pwa.js'

describe('PWA Workbox Icon & Asset Caching Configuration', () => {
  test('should ignore every query parameter used in @mdi/font @font-face URLs during precache lookup', () => {
    const mdiCssPath = resolve(
      process.cwd(),
      'node_modules/@mdi/font/css/materialdesignicons.css',
    )
    const mdiCss = fs.readFileSync(mdiCssPath, 'utf-8')
    const fontFaceMatch = mdiCss.match(/@font-face\s*\{[\s\S]*?\}/)
    assert.ok(fontFaceMatch, 'Expected @font-face block in @mdi/font CSS')

    const urlMatches = [...fontFaceMatch[0].matchAll(/url\(["']?([^"')]+)["']?\)/g)]
    assert.ok(urlMatches.length > 0, 'Expected font URLs inside @font-face')

    const queryParamNames = new Set()
    for (const [, rawUrl] of urlMatches) {
      const parsed = new URL(rawUrl, 'https://example.invalid/css/')
      for (const key of parsed.searchParams.keys()) {
        queryParamNames.add(key)
      }
    }

    assert.ok(queryParamNames.has('v'), 'Expected ?v=... query param in @mdi/font CSS URLs')
    const ignoredPatterns = pwaWorkboxConfig.ignoreURLParametersMatching || []
    for (const param of queryParamNames) {
      assert.ok(
        ignoredPatterns.some((re) => re.test(param)),
        `Workbox ignoreURLParametersMatching must ignore "${param}" so precached fonts match CSS URLs`,
      )
    }
  })

  test('should precache modern woff2/woff icon fonts and omit legacy eot/ttf bloat', () => {
    const globStr = (pwaWorkboxConfig.globPatterns || []).join(' ')
    assert.match(globStr, /\bwoff2\b/)
    assert.match(globStr, /\bwoff\b/)
    assert.doesNotMatch(globStr, /\beot\b/)
    assert.doesNotMatch(globStr, /\bttf\b/)
  })

  test('should match static font URLs with and without version query parameters in runtimeCaching', () => {
    const fontRule = (pwaWorkboxConfig.runtimeCaching || []).find(
      (rule) => rule.options?.cacheName === 'static-fonts-cache',
    )
    assert.ok(fontRule, 'Expected static-fonts-cache runtimeCaching rule')

    assert.ok(
      fontRule.urlPattern.test(
        'https://example.com/assets/materialdesignicons-webfont-Dp5v-WZN.woff2?v=7.4.47',
      ),
    )
    assert.ok(fontRule.urlPattern.test('https://example.com/assets/font.woff2'))
    assert.ok(fontRule.urlPattern.test('https://example.com/assets/font.ttf?v=7.4.47'))
    assert.equal(fontRule.urlPattern.test('https://example.com/assets/app.js?v=1'), false)
  })

  test('should match image URLs with and without query parameters in runtimeCaching', () => {
    const imgRule = (pwaWorkboxConfig.runtimeCaching || []).find(
      (rule) => rule.options?.cacheName === 'images-cache',
    )
    assert.ok(imgRule, 'Expected images-cache runtimeCaching rule')

    assert.ok(imgRule.urlPattern.test('https://example.com/img/logo.png?v=1'))
    assert.ok(imgRule.urlPattern.test('https://example.com/img/logo.png'))
    assert.equal(imgRule.urlPattern.test('https://example.com/assets/app.css?v=1'), false)
  })
})
