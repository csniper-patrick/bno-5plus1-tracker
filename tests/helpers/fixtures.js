/**
 * Shared test fixtures for Node unit test suites.
 */

export const enc = (str) => new TextEncoder().encode(str)

/**
 * Creates a real File object (supported natively in Node >=22 and browsers).
 *
 * @param {string|Uint8Array} content
 * @param {string} name
 * @param {string} [type='application/pdf']
 * @returns {File}
 */
export function makeFile(content, name, type = 'application/pdf') {
  const bytes = typeof content === 'string' ? enc(content) : content
  return new File([bytes], name, { type })
}

/**
 * Installs an in-memory localStorage polyfill on globalThis when running outside a browser.
 */
export function ensureLocalStorage() {
  if (typeof globalThis.localStorage === 'undefined') {
    const map = new Map()
    globalThis.localStorage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
      clear: () => map.clear(),
    }
  }
}
