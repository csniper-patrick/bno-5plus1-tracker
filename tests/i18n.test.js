import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { isChineseLocale, getInitialLocale } from '../src/plugins/i18n.js'
import en from '../src/locales/en.js'
import zhHK from '../src/locales/zh-HK.js'
import { REFERENCE_LINKS } from '../src/constants/references.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

describe('Chinese Locale Detection (isChineseLocale)', () => {
  it('should identify standard Chinese language tags and regions', () => {
    const chineseLocales = [
      'zh',
      'zh-HK',
      'zh-hk',
      'ZH-HK',
      'zh-TW',
      'zh-tw',
      'zh-CN',
      'zh-cn',
      'zh-SG',
      'zh-sg',
      'zh-MO',
      'zh-mo',
      'zh-Hans',
      'zh-Hant',
      'zh-Hant-HK',
      'zh-Hant-TW',
      'zh-Hans-CN',
      'zh_HK',
      'zh_TW',
      'zh_CN',
    ]

    for (const locale of chineseLocales) {
      assert.strictEqual(
        isChineseLocale(locale),
        true,
        `Expected ${locale} to be recognized as a Chinese locale`,
      )
    }
  })

  it('should identify Cantonese and script variant tags', () => {
    const cantoneseAndScripts = [
      'yue',
      'yue-HK',
      'yue-hk',
      'yue-Hant',
      'yue-Hans',
      'zh-yue',
      'und-Hant',
      'und-Hans',
    ]

    for (const locale of cantoneseAndScripts) {
      assert.strictEqual(
        isChineseLocale(locale),
        true,
        `Expected ${locale} to be recognized as a Chinese locale`,
      )
    }
  })

  it('should reject non-Chinese languages including regional English', () => {
    const nonChineseLocales = [
      'en',
      'en-US',
      'en-GB',
      'en-HK', // English in Hong Kong -> not Chinese
      'en-TW',
      'en-CA',
      'en-AU',
      'fr',
      'fr-FR',
      'de-DE',
      'ja',
      'ja-JP',
      'ko-KR',
      'es-ES',
      'pt-BR',
      'it-IT',
    ]

    for (const locale of nonChineseLocales) {
      assert.strictEqual(
        isChineseLocale(locale),
        false,
        `Expected ${locale} NOT to be recognized as a Chinese locale`,
      )
    }
  })

  it('should handle falsy, non-string, or malformed inputs safely', () => {
    assert.strictEqual(isChineseLocale(null), false)
    assert.strictEqual(isChineseLocale(undefined), false)
    assert.strictEqual(isChineseLocale(''), false)
    assert.strictEqual(isChineseLocale('   '), false)
    assert.strictEqual(isChineseLocale(123), false)
    assert.strictEqual(isChineseLocale({}), false)
    assert.strictEqual(isChineseLocale(['zh']), false)
  })
})

describe('Initial Locale Resolution (getInitialLocale)', () => {
  function createMockStorage(store = {}) {
    return {
      getItem(key) {
        return store[key] || null
      },
      setItem(key, value) {
        store[key] = String(value)
      },
    }
  }

  it('should prioritize localStorage saved choice over browser language', () => {
    // User explicitly saved 'en' even though browser is 'zh-HK'
    const storageEn = createMockStorage({ bno_tracker_locale: 'en' })
    const navZh = { language: 'zh-HK', languages: ['zh-HK', 'en'] }
    assert.strictEqual(getInitialLocale(navZh, storageEn), 'en')

    // User explicitly saved 'zh-HK' even though browser is 'en-GB'
    const storageZh = createMockStorage({ bno_tracker_locale: 'zh-HK' })
    const navEn = { language: 'en-GB', languages: ['en-GB', 'en'] }
    assert.strictEqual(getInitialLocale(navEn, storageZh), 'zh-HK')
  })

  it('should ignore invalid or unknown values in localStorage and fallback to browser detection', () => {
    const storageInvalid = createMockStorage({ bno_tracker_locale: 'fr' })
    const navZh = { language: 'zh-CN', languages: ['zh-CN'] }
    assert.strictEqual(getInitialLocale(navZh, storageInvalid), 'zh-HK')

    const navEn = { language: 'en-US', languages: ['en-US'] }
    assert.strictEqual(getInitialLocale(navEn, storageInvalid), 'en')
  })

  it('should detect Chinese locale from navigator.languages list', () => {
    const emptyStorage = createMockStorage()

    // Chinese as preferred secondary language
    const nav1 = { language: 'en-US', languages: ['en-US', 'zh-HK'] }
    assert.strictEqual(getInitialLocale(nav1, emptyStorage), 'zh-HK')

    // Chinese as primary language
    const nav2 = { language: 'zh-TW', languages: ['zh-TW', 'en'] }
    assert.strictEqual(getInitialLocale(nav2, emptyStorage), 'zh-HK')

    // Cantonese language in list
    const nav3 = { language: 'yue-HK', languages: ['yue-HK', 'en'] }
    assert.strictEqual(getInitialLocale(nav3, emptyStorage), 'zh-HK')
  })

  it('should detect Chinese locale from navigator.language, userLanguage, browserLanguage, or systemLanguage', () => {
    const emptyStorage = createMockStorage()

    assert.strictEqual(getInitialLocale({ language: 'zh-CN' }, emptyStorage), 'zh-HK')
    assert.strictEqual(getInitialLocale({ userLanguage: 'zh-HK' }, emptyStorage), 'zh-HK')
    assert.strictEqual(getInitialLocale({ browserLanguage: 'zh-TW' }, emptyStorage), 'zh-HK')
    assert.strictEqual(getInitialLocale({ systemLanguage: 'zh-SG' }, emptyStorage), 'zh-HK')
  })

  it('should fallback to English when browser language is not Chinese', () => {
    const emptyStorage = createMockStorage()

    assert.strictEqual(
      getInitialLocale({ language: 'en-US', languages: ['en-US'] }, emptyStorage),
      'en',
    )
    assert.strictEqual(
      getInitialLocale({ language: 'en-GB', languages: ['en-GB'] }, emptyStorage),
      'en',
    )
    assert.strictEqual(
      getInitialLocale({ language: 'en-HK', languages: ['en-HK'] }, emptyStorage),
      'en',
    )
    assert.strictEqual(
      getInitialLocale({ language: 'ja-JP', languages: ['ja-JP'] }, emptyStorage),
      'en',
    )
    assert.strictEqual(
      getInitialLocale({ language: 'fr-FR', languages: ['fr-FR'] }, emptyStorage),
      'en',
    )
  })

  it('should fallback to English when navigator and storage are null or undefined', () => {
    assert.strictEqual(getInitialLocale(null, null), 'en')
    assert.strictEqual(getInitialLocale({}, {}), 'en')

    // Avoid depending on host OS navigator.language by checking explicit undefined with stubbed global
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { language: 'en-GB' },
    })
    try {
      assert.strictEqual(getInitialLocale(undefined, undefined), 'en')
    } finally {
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav)
      else delete globalThis.navigator
    }
  })

  it('should handle yue_HK underscores, whitespace, malformed tags, and empty navigator.languages', () => {
    const emptyStorage = createMockStorage()
    assert.strictEqual(isChineseLocale('yue_HK'), true)
    assert.strictEqual(isChineseLocale('  zh-HK  '), true)
    assert.strictEqual(isChineseLocale('bad_!@#'), false)
    assert.strictEqual(
      getInitialLocale({ languages: [], language: 'zh-TW' }, emptyStorage),
      'zh-HK',
    )
    assert.strictEqual(getInitialLocale({ languages: [], language: 'en-US' }, emptyStorage), 'en')
  })

  it('should configure default i18n instance with expected locales and Composition mode', async () => {
    const { default: i18n } = await import('../src/plugins/i18n.js')
    assert.strictEqual(i18n.global.fallbackLocale.value, 'en')
    assert.ok(i18n.global.availableLocales.includes('en'))
    assert.ok(i18n.global.availableLocales.includes('zh-HK'))
  })

  it('should gracefully handle localStorage throwing access exceptions', () => {
    const throwingStorage = {
      getItem() {
        throw new Error('Access denied / Private browsing mode')
      },
    }
    const navZh = { language: 'zh-TW', languages: ['zh-TW'] }
    assert.strictEqual(getInitialLocale(navZh, throwingStorage), 'zh-HK')

    const navEn = { language: 'en-US', languages: ['en-US'] }
    assert.strictEqual(getInitialLocale(navEn, throwingStorage), 'en')
  })
})

function collectLeafKeys(obj, prefix = '', out = new Set()) {
  for (const [key, val] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      collectLeafKeys(val, full, out)
    } else {
      out.add(full)
    }
  }
  return out
}

function findDuplicateObjectKeys(sourceText) {
  const lines = sourceText.split(/\r?\n/)
  const stack = []
  const duplicates = []
  const keyRe = /^\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_$][A-Za-z0-9_$]*))\s*:/

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('//')) continue

    const m = line.match(keyRe)
    if (m && stack.length > 0) {
      const key = m[1] ?? m[2] ?? m[3]
      const current = stack[stack.length - 1]
      if (current.keys.has(key)) {
        duplicates.push(
          `${current.path ? current.path + '.' : ''}${key} (lines ${current.keys.get(key)} & ${i + 1})`,
        )
      } else {
        current.keys.set(key, i + 1)
      }
      if (trimmed.endsWith('{')) {
        stack.push({ path: current.path ? `${current.path}.${key}` : key, keys: new Map() })
        continue
      }
    } else if (trimmed.startsWith('export default {')) {
      stack.push({ path: '', keys: new Map() })
      continue
    }

    if ((trimmed === '},' || trimmed === '}') && stack.length > 0) {
      stack.pop()
    }
  }
  return duplicates
}

describe('Locale Dictionary Parity & Duplicate Key Check', () => {
  it('en.js and zh-HK.js should have identical recursive key sets', () => {
    const enKeys = collectLeafKeys(en)
    const zhKeys = collectLeafKeys(zhHK)

    const missingInZh = [...enKeys].filter((k) => !zhKeys.has(k))
    const missingInEn = [...zhKeys].filter((k) => !enKeys.has(k))

    assert.deepStrictEqual(missingInZh, [], `Keys missing in zh-HK.js: ${missingInZh.join(', ')}`)
    assert.deepStrictEqual(missingInEn, [], `Keys missing in en.js: ${missingInEn.join(', ')}`)
  })

  it('en.js and zh-HK.js should not contain duplicate object keys', () => {
    const enSource = readFileSync(join(__dirname, '../src/locales/en.js'), 'utf8')
    const zhSource = readFileSync(join(__dirname, '../src/locales/zh-HK.js'), 'utf8')

    const enDupes = findDuplicateObjectKeys(enSource)
    const zhDupes = findDuplicateObjectKeys(zhSource)

    assert.deepStrictEqual(enDupes, [], `Duplicate keys in en.js: ${enDupes.join('; ')}`)
    assert.deepStrictEqual(zhDupes, [], `Duplicate keys in zh-HK.js: ${zhDupes.join('; ')}`)
  })

  it('should have no orphaned i18n keys and no missing static translation references in src/', () => {
    const srcRoot = join(__dirname, '../src')
    const walk = (dir) => {
      const out = []
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, ent.name)
        if (ent.isDirectory()) out.push(...walk(full))
        else if (full.endsWith('.js') || full.endsWith('.vue')) out.push(full)
      }
      return out
    }

    const stripComments = (src) =>
      src
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1')

    const srcFiles = walk(srcRoot).filter((f) => !f.includes(`${join('src', 'locales')}`))
    const strippedByFile = srcFiles.map((file) => ({
      file,
      code: stripComments(readFileSync(file, 'utf8')),
    }))
    const srcContent = strippedByFile.map((entry) => entry.code).join('\n')

    const refIdSet = new Set(REFERENCE_LINKS.map((link) => link.id.replace(/-/g, '_')))

    const docsConst = readFileSync(join(srcRoot, 'constants/documents.js'), 'utf8')
    const folderKeySet = new Set(
      [...docsConst.matchAll(/id:\s*'([a-z0-9_]+)'/g)].map((m) => `document.folder_${m[1]}`),
    )

    const usedLiteralKeys = new Set()
    for (const m of srcContent.matchAll(/['"`]([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)['"`]/g)) {
      usedLiteralKeys.add(m[1])
    }

    const allKeys = collectLeafKeys(en)
    const orphaned = []
    for (const key of allKeys) {
      if (key.startsWith('reference.links.')) {
        if (!refIdSet.has(key.split('.')[2])) orphaned.push(key)
        continue
      }
      if (folderKeySet.has(key)) continue
      if (!usedLiteralKeys.has(key)) orphaned.push(key)
    }

    const missingRefs = []
    for (const { file, code } of strippedByFile) {
      for (const m of code.matchAll(
        /(?:^|[^\w.$])(?:\$t|\$tm|t|keypath=)\s*\(?\s*['"]([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)['"]/g,
      )) {
        if (!allKeys.has(m[1])) missingRefs.push(`${file}: ${m[1]}`)
      }
    }

    assert.deepStrictEqual(orphaned, [], `Orphaned i18n keys: ${orphaned.join(', ')}`)
    assert.deepStrictEqual(missingRefs, [], `Missing i18n references: ${missingRefs.join(', ')}`)
  })
})
