import { computed, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { checkBackendHealth } from '@/services/health'

export type BackendStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'ready'; readonly appVersion: string }
  | { readonly kind: 'error'; readonly message: string }

/** Root application readiness store using Pinia Setup Store conventions. */
export const useBoothStore = defineStore('booth', () => {
  const backendStatus = shallowRef<BackendStatus>({ kind: 'idle' })

  const isBackendReady = computed(() => backendStatus.value.kind === 'ready')

  async function verifyBackend(): Promise<void> {
    backendStatus.value = { kind: 'checking' }
    const result = await checkBackendHealth()

    if (result.ok) {
      backendStatus.value = {
        kind: 'ready',
        appVersion: result.value.appVersion,
      }
      return
    }

    backendStatus.value = {
      kind: 'error',
      message: result.error.message,
    }
  }

  return {
    backendStatus,
    isBackendReady,
    verifyBackend,
  }
})
