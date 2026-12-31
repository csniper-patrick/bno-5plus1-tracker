/**
 * Workbox PWA caching configuration.
 * Shared between VitePWA in vite.config.js and unit tests so tests can verify
 * precache URL parameter handling and runtime font/image matchers without
 * importing bundler-native bindings.
 */
export const pwaWorkboxConfig = {
  cleanupOutdatedCaches: true,
  maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
  ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
  globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,webmanifest}'],
  runtimeCaching: [
    {
      urlPattern: /\.(?:png|jpg|jpeg|svg|gif|tiff|bmp|webp|ico)(?:\?.*)?$/i,
      handler: 'CacheFirst',
      options: {
        cacheName: 'images-cache',
        expiration: {
          maxEntries: 60,
          maxAgeSeconds: 30 * 24 * 60 * 60, // 30 Days
        },
        cacheableResponse: {
          statuses: [0, 200],
        },
      },
    },
    {
      urlPattern: /\.(?:woff|woff2|eot|ttf|otf)(?:\?.*)?$/i,
      handler: 'CacheFirst',
      options: {
        cacheName: 'static-fonts-cache',
        expiration: {
          maxEntries: 30,
          maxAgeSeconds: 60 * 24 * 60 * 60, // 60 days
        },
        cacheableResponse: {
          statuses: [0, 200],
        },
      },
    },
    {
      urlPattern:
        /^https:\/\/(?:cdn\.jsdelivr\.net|fonts\.gstatic\.com|cdnjs\.cloudflare\.com)\/.*/i,
      handler: 'CacheFirst',
      options: {
        cacheName: 'external-cdn-assets',
        expiration: {
          maxEntries: 30,
          maxAgeSeconds: 60 * 24 * 60 * 60,
        },
        cacheableResponse: {
          statuses: [0, 200],
        },
      },
    },
  ],
}
