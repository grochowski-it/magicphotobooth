<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'
import OperatorDrawer from '@/components/OperatorDrawer.vue'
import PrintView from '@/views/PrintView.vue'
import SessionView from '@/views/SessionView.vue'
import StartView from '@/views/StartView.vue'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state } = storeToRefs(sessionStore)
const { initRemoteTriggerListener, disposeRemoteTriggerListener } = sessionStore
const { hydrateBackendFolders, refreshHardwareStatus } = settingsStore

const isOperatorOpen = shallowRef(false)
let statusPollId: number | null = null

const activeScreen = computed<'start' | 'session' | 'print'>(() => {
  switch (state.value.kind) {
    case 'idle':
      return 'start'
    case 'summary':
    case 'printing':
    case 'printed':
      return 'print'
    case 'error':
      return state.value.returnTo === 'summary' ? 'print' : 'session'
    default:
      return 'session'
  }
})

function handleKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'o') {
    event.preventDefault()
    isOperatorOpen.value = !isOperatorOpen.value
  }
}

onMounted(() => {
  void (async () => {
    await hydrateBackendFolders()
    await refreshHardwareStatus()
  })()
  void initRemoteTriggerListener()
  window.addEventListener('keydown', handleKeydown)
  statusPollId = window.setInterval(() => {
    if (state.value.kind === 'idle') {
      void refreshHardwareStatus()
    }
  }, 5000)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
  if (statusPollId !== null) {
    window.clearInterval(statusPollId)
    statusPollId = null
  }
  disposeRemoteTriggerListener()
})
</script>

<template>
  <StartView
    v-if="activeScreen === 'start'"
    @open-operator="isOperatorOpen = true"
  />
  <SessionView v-else-if="activeScreen === 'session'" />
  <PrintView v-else />

  <OperatorDrawer v-model:open="isOperatorOpen" />
</template>
