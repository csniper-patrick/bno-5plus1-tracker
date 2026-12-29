import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DOWNLOAD_REVOKE_DELAY_MS,
  shareOrDownloadZipBackup,
} from '../src/services/zipService.js'

function createMockDownloadEnv({ clickImpl, appendChildImpl, removeChildImpl } = {}) {
  const calls = {
    createdUrls: [],
    revokedUrls: [],
    createdElements: [],
    appended: [],
    removed: [],
    clicked: 0,
    timers: [],
  }

  const scheduled = []

  const link = {
    href: '',
    download: '',
    click() {
      calls.clicked += 1
      if (clickImpl) clickImpl()
    },
  }

  const documentObj = {
    createElement(tag) {
      calls.createdElements.push(tag)
      return link
    },
    body: {
      appendChild(el) {
        calls.appended.push(el)
        if (appendChildImpl) appendChildImpl(el)
      },
      removeChild(el) {
        calls.removed.push(el)
        if (removeChildImpl) removeChildImpl(el)
      },
    },
  }

  const urlObj = {
    createObjectURL(blob) {
      calls.createdUrls.push(blob)
      return 'blob:mock-zip-url'
    },
    revokeObjectURL(url) {
      calls.revokedUrls.push(url)
    },
  }

  const setTimeoutFn = (fn, delay) => {
    calls.timers.push(delay)
    scheduled.push(fn)
    return { unref() {} }
  }

  const flushTimers = () => {
    while (scheduled.length > 0) {
      const fn = scheduled.shift()
      fn()
    }
  }

  return { calls, link, documentObj, urlObj, setTimeoutFn, flushTimers }
}

describe('shareOrDownloadZipBackup', () => {
  const sampleBlob = new Blob(['mock zip contents'], { type: 'application/zip' })
  const filename = 'bno-5plus1-tracker-backup_Alice_2026-12-29.zip'

  async function runFallbackCase({
    navigatorObj,
    FileCtor = File,
    expectedWarns,
    label,
    warnMock,
  }) {
    warnMock.mock.resetCalls()
    const { calls, link, documentObj, urlObj, setTimeoutFn, flushTimers } = createMockDownloadEnv()

    const result = await shareOrDownloadZipBackup(sampleBlob, filename, {
      navigatorObj,
      documentObj,
      urlObj,
      FileCtor,
      setTimeoutFn,
    })

    assert.deepStrictEqual(result, { method: 'download' }, label)
    assert.strictEqual(warnMock.mock.callCount(), expectedWarns, label)
    assert.deepStrictEqual(calls.createdElements, ['a'], label)
    assert.strictEqual(link.href, 'blob:mock-zip-url', label)
    assert.strictEqual(link.download, filename, label)
    assert.deepStrictEqual(calls.appended, [link], label)
    assert.strictEqual(calls.clicked, 1, label)
    assert.deepStrictEqual(calls.removed, [link], label)
    assert.deepStrictEqual(calls.revokedUrls, [], label)
    assert.deepStrictEqual(calls.timers, [DOWNLOAD_REVOKE_DELAY_MS], label)
    flushTimers()
    assert.deepStrictEqual(calls.revokedUrls, ['blob:mock-zip-url'], label)
  }

  it('uses Web Share API with files-only payload and skips fallback download when supported', async () => {
    const { calls, documentObj, urlObj, setTimeoutFn } = createMockDownloadEnv()
    let canShareThis = null
    let shareThis = null
    let sharedData = null

    const navigatorObj = {
      canShare(data) {
        canShareThis = this
        return Array.isArray(data?.files) && data.files.length === 1
      },
      async share(data) {
        shareThis = this
        sharedData = data
      },
    }

    const result = await shareOrDownloadZipBackup(sampleBlob, filename, {
      navigatorObj,
      documentObj,
      urlObj,
      FileCtor: File,
      setTimeoutFn,
    })

    assert.deepStrictEqual(result, { method: 'share' })
    assert.strictEqual(canShareThis, navigatorObj)
    assert.strictEqual(shareThis, navigatorObj)
    assert.deepStrictEqual(Object.keys(sharedData), ['files'])
    assert.strictEqual(sharedData.files.length, 1)
    assert.strictEqual(sharedData.files[0].name, filename)
    assert.strictEqual(sharedData.files[0].type, 'application/zip')
    assert.strictEqual(calls.createdUrls.length, 0)
    assert.strictEqual(calls.createdElements.length, 0)
    assert.strictEqual(calls.clicked, 0)
    assert.strictEqual(calls.timers.length, 0)
  })

  it('falls back to direct download on AbortError without warning, and warns on other share errors', async (t) => {
    const warnMock = t.mock.method(console, 'warn', () => {})

    const cases = [
      {
        label: 'AbortError',
        err: Object.assign(new Error('Share canceled'), { name: 'AbortError' }),
        expectedWarns: 0,
      },
      {
        label: 'NotAllowedError',
        err: Object.assign(new Error('User activation expired'), { name: 'NotAllowedError' }),
        expectedWarns: 1,
      },
      {
        label: 'generic error',
        err: new Error('Unexpected share failure'),
        expectedWarns: 1,
      },
    ]

    for (const { label, err, expectedWarns } of cases) {
      await runFallbackCase({
        navigatorObj: {
          canShare() {
            return true
          },
          async share() {
            throw err
          },
        },
        expectedWarns,
        label,
        warnMock,
      })
    }
  })

  it('falls back directly to download in unsupported environments or when preparation throws', async (t) => {
    const warnMock = t.mock.method(console, 'warn', () => {})

    const cases = [
      { label: 'undefined navigator', navigatorObj: undefined, expectedWarns: 0 },
      { label: 'missing share', navigatorObj: { canShare: () => true }, expectedWarns: 0 },
      { label: 'missing canShare', navigatorObj: { share: async () => {} }, expectedWarns: 0 },
      {
        label: 'canShare returns false',
        navigatorObj: {
          canShare: () => false,
          share: async () => {
            throw new Error('share should not be called')
          },
        },
        expectedWarns: 0,
      },
      {
        label: 'canShare throws',
        navigatorObj: {
          canShare: () => {
            throw new TypeError('Unsupported share data')
          },
          share: async () => {
            throw new Error('share should not be called')
          },
        },
        expectedWarns: 1,
      },
      {
        label: 'FileCtor throws',
        navigatorObj: {
          canShare: () => true,
          share: async () => {
            throw new Error('share should not be called')
          },
        },
        FileCtor: class BrokenFile {
          constructor() {
            throw new TypeError('File constructor failed')
          }
        },
        expectedWarns: 1,
      },
    ]

    for (const { label, navigatorObj, FileCtor, expectedWarns } of cases) {
      await runFallbackCase({
        navigatorObj,
        FileCtor,
        expectedWarns,
        label,
        warnMock,
      })
    }
  })

  it('revokes Object URL immediately when setTimeout is unavailable', async () => {
    const { calls, link, documentObj, urlObj } = createMockDownloadEnv()

    const result = await shareOrDownloadZipBackup(sampleBlob, filename, {
      navigatorObj: undefined,
      documentObj,
      urlObj,
      FileCtor: File,
      setTimeoutFn: undefined,
    })

    assert.deepStrictEqual(result, { method: 'download' })
    assert.deepStrictEqual(calls.removed, [link])
    assert.deepStrictEqual(calls.revokedUrls, ['blob:mock-zip-url'])
  })

  it('revokes Object URL immediately and warns when setTimeoutFn throws', async (t) => {
    const warnMock = t.mock.method(console, 'warn', () => {})
    const { calls, link, documentObj, urlObj } = createMockDownloadEnv()

    const result = await shareOrDownloadZipBackup(sampleBlob, filename, {
      navigatorObj: undefined,
      documentObj,
      urlObj,
      FileCtor: File,
      setTimeoutFn() {
        throw new TypeError('Illegal invocation')
      },
    })

    assert.deepStrictEqual(result, { method: 'download' })
    assert.strictEqual(warnMock.mock.callCount(), 1)
    assert.deepStrictEqual(calls.removed, [link])
    assert.deepStrictEqual(calls.revokedUrls, ['blob:mock-zip-url'])
  })

  it('throws a clear error when browser download APIs are unavailable', async () => {
    const envCases = [
      {
        label: 'undefined urlObj',
        urlObj: undefined,
        documentObj: createMockDownloadEnv().documentObj,
      },
      {
        label: 'missing document.body',
        urlObj: createMockDownloadEnv().urlObj,
        documentObj: { createElement: () => ({}), body: null },
      },
    ]

    for (const { label, urlObj, documentObj } of envCases) {
      await assert.rejects(
        () =>
          shareOrDownloadZipBackup(sampleBlob, filename, {
            navigatorObj: undefined,
            documentObj,
            urlObj,
            FileCtor: File,
          }),
        /Browser download APIs are unavailable/,
        label,
      )
    }
  })

  it('cleans up DOM node and revokes Object URL even when link.click() throws', async () => {
    const { calls, link, documentObj, urlObj, setTimeoutFn, flushTimers } = createMockDownloadEnv({
      clickImpl() {
        throw new Error('click blocked')
      },
    })

    await assert.rejects(
      () =>
        shareOrDownloadZipBackup(sampleBlob, filename, {
          navigatorObj: undefined,
          documentObj,
          urlObj,
          FileCtor: File,
          setTimeoutFn,
        }),
      /click blocked/,
    )

    assert.strictEqual(calls.clicked, 1)
    assert.deepStrictEqual(calls.removed, [link])
    assert.deepStrictEqual(calls.revokedUrls, [])
    flushTimers()
    assert.deepStrictEqual(calls.revokedUrls, ['blob:mock-zip-url'])
  })

  it('skips removeChild and avoids spurious warning when appendChild throws', async (t) => {
    const warnMock = t.mock.method(console, 'warn', () => {})
    const { calls, documentObj, urlObj, setTimeoutFn, flushTimers } = createMockDownloadEnv({
      appendChildImpl() {
        throw new Error('append failed')
      },
    })

    await assert.rejects(
      () =>
        shareOrDownloadZipBackup(sampleBlob, filename, {
          navigatorObj: undefined,
          documentObj,
          urlObj,
          FileCtor: File,
          setTimeoutFn,
        }),
      /append failed/,
    )

    assert.deepStrictEqual(calls.removed, [])
    assert.strictEqual(warnMock.mock.callCount(), 0)
    assert.deepStrictEqual(calls.revokedUrls, [])
    flushTimers()
    assert.deepStrictEqual(calls.revokedUrls, ['blob:mock-zip-url'])
  })

  it('still schedules Object URL revocation and warns if removeChild throws during cleanup', async (t) => {
    const warnMock = t.mock.method(console, 'warn', () => {})
    const { calls, link, documentObj, urlObj, setTimeoutFn, flushTimers } = createMockDownloadEnv({
      removeChildImpl() {
        throw new Error('node already detached')
      },
    })

    const result = await shareOrDownloadZipBackup(sampleBlob, filename, {
      navigatorObj: undefined,
      documentObj,
      urlObj,
      FileCtor: File,
      setTimeoutFn,
    })

    assert.deepStrictEqual(result, { method: 'download' })
    assert.deepStrictEqual(calls.removed, [link])
    assert.strictEqual(warnMock.mock.callCount(), 1)
    assert.deepStrictEqual(calls.revokedUrls, [])
    flushTimers()
    assert.deepStrictEqual(calls.revokedUrls, ['blob:mock-zip-url'])
  })
})
