<script>
/**
 * ReloadPrompt Component
 * Listens to VitePWA service worker events (`offlineReady` and `needRefresh`).
 * Displays an interactive Vuetify snackbar prompting the user to update the app
 * when a new release build is available or confirming offline readiness.
 */
import { useRegisterSW } from 'virtual:pwa-register/vue'

export default {
  name: 'ReloadPrompt',

  data() {
    const swState = { intervalId: null, isUnmounted: false }
    const { offlineReady, needRefresh, updateServiceWorker } = useRegisterSW({
      onRegisteredSW(swUrl, r) {
        if (r && !swState.isUnmounted) {
          if (swState.intervalId !== null) {
            clearInterval(swState.intervalId)
          }
          // Periodically check for service worker updates every 1 hour (60 * 60 * 1000 ms)
          swState.intervalId = setInterval(
            () => {
              r.update()
            },
            60 * 60 * 1000,
          )
        }
      },
    })
    return {
      offlineReady,
      needRefresh,
      updateServiceWorker,
      swState,
    }
  },

  unmounted() {
    if (this.swState) {
      this.swState.isUnmounted = true
      if (this.swState.intervalId !== null) {
        clearInterval(this.swState.intervalId)
        this.swState.intervalId = null
      }
    }
  },

  methods: {
    /**
     * Triggers service worker cache update and reloads window to apply latest app assets.
     */
    async handleUpdate() {
      await this.updateServiceWorker(true)
      window.location.reload()
    },

    /**
     * Dismisses update snackbar notification.
     */
    close() {
      this.offlineReady = false
      this.needRefresh = false
    },
  },
}
</script>

<template>
  <div v-if="offlineReady || needRefresh">
    <v-snackbar
      :model-value="offlineReady || needRefresh"
      :timeout="-1"
      color="primary"
      location="bottom right"
      elevation="6"
      class="pa-2"
    >
      <div class="d-flex align-center ga-3">
        <v-icon
          :icon="needRefresh ? 'mdi-update' : 'mdi-check-circle-outline'"
          size="large"
        ></v-icon>
        <div>
          <div class="font-weight-bold">
            {{ needRefresh ? $t('pwa.new_version') : $t('pwa.offline_ready') }}
          </div>
          <div class="text-caption">
            {{ needRefresh ? $t('pwa.new_version_desc') : $t('pwa.offline_desc') }}
          </div>
        </div>
      </div>

      <template #actions>
        <v-btn
          v-if="needRefresh"
          color="warning"
          variant="flat"
          size="small"
          prepend-icon="mdi-refresh"
          class="font-weight-bold"
          @click="handleUpdate"
        >
          {{ $t('pwa.refresh') }}
        </v-btn>
        <v-btn variant="text" size="small" icon="mdi-close" @click="close"></v-btn>
      </template>
    </v-snackbar>
  </div>
</template>
