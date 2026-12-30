<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef } from 'vue'
import { listRawArchivePhotos, readRawArchivePhoto } from '@/services/printer'

const SLIDE_DISPLAY_MS = 6000
const CROSSFADE_MS = 700
const CLEANUP_AFTER_FADE_MS = CROSSFADE_MS + 60
const MAX_DISPLAY_WIDTH_PX = 1920
const DISMISS_AFTER_POINTERUP_MS = 280
const DISMISS_FALLBACK_MAX_MS = 900

const props = defineProps<{
  readonly initialFilenames: readonly string[]
}>()

const emit = defineEmits<{
  dismiss: []
}>()

const slotAUrl = shallowRef<string | null>(null)
const slotBUrl = shallowRef<string | null>(null)
const activeSlot = shallowRef<'a' | 'b'>('a')
const incomingSlot = shallowRef<'a' | 'b' | null>(null)
const isSlotAVisible = shallowRef(false)
const isSlotBVisible = shallowRef(false)
const isDismissing = shallowRef(false)

let runId = 0
let disposed = false
let filenames: readonly string[] = props.initialFilenames
let currentIndex = -1
let currentDisplayedFilename: string | null = null
let nextSlideTimerId: number | null = null
let fadeCleanupTimerId: number | null = null
let dismissCooldownTimerId: number | null = null
let dismissFallbackTimerId: number | null = null

function clearTimers(): void {
  if (nextSlideTimerId !== null) {
    window.clearTimeout(nextSlideTimerId)
    nextSlideTimerId = null
  }
  if (fadeCleanupTimerId !== null) {
    window.clearTimeout(fadeCleanupTimerId)
    fadeCleanupTimerId = null
  }
  if (dismissCooldownTimerId !== null) {
    window.clearTimeout(dismissCooldownTimerId)
    dismissCooldownTimerId = null
  }
  if (dismissFallbackTimerId !== null) {
    window.clearTimeout(dismissFallbackTimerId)
    dismissFallbackTimerId = null
  }
}

function revokeUrl(url: string | null): void {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url)
  }
}

function finishDismiss(): void {
  if (disposed) return
  clearTimers()
  emit('dismiss')
}

function handlePointerDown(): void {
  if (isDismissing.value) return
  isDismissing.value = true
  runId += 1
  if (nextSlideTimerId !== null) {
    window.clearTimeout(nextSlideTimerId)
    nextSlideTimerId = null
  }
  // Safety cap in case pointerup/pointercancel never arrives on exotic IR touch controllers.
  dismissFallbackTimerId = window.setTimeout(() => {
    finishDismiss()
  }, DISMISS_FALLBACK_MAX_MS)
}

function handlePointerRelease(): void {
  if (!isDismissing.value) {
    handlePointerDown()
  }
  if (dismissCooldownTimerId !== null) {
    window.clearTimeout(dismissCooldownTimerId)
  }
  dismissCooldownTimerId = window.setTimeout(() => {
    finishDismiss()
  }, DISMISS_AFTER_POINTERUP_MS)
}

async function decodeScaledBlobUrl(buffer: ArrayBuffer): Promise<string> {
  const sourceBlob = new Blob([buffer], { type: 'image/jpeg' })

  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null
    try {
      bitmap = await createImageBitmap(sourceBlob)
      if (bitmap.width > MAX_DISPLAY_WIDTH_PX) {
        const scale = MAX_DISPLAY_WIDTH_PX / bitmap.width
        const targetW = MAX_DISPLAY_WIDTH_PX
        const targetH = Math.max(1, Math.round(bitmap.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = targetW
        canvas.height = targetH
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.imageSmoothingEnabled = true
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(bitmap, 0, 0, targetW, targetH)
          const resizedBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.9),
          )
          if (resizedBlob) {
            return URL.createObjectURL(resizedBlob)
          }
        }
      }
    } catch {
      // Fallback to original JPEG blob when createImageBitmap is unavailable.
    } finally {
      bitmap?.close()
    }
  }

  return URL.createObjectURL(sourceBlob)
}

async function preloadImage(url: string): Promise<void> {
  const img = new Image()
  img.src = url
  if (typeof img.decode === 'function') {
    try {
      await img.decode()
      return
    } catch {
      // Fallback to onload below.
    }
  }
  await new Promise<void>((resolve, reject) => {
    if (img.complete && img.naturalWidth > 0) {
      resolve()
      return
    }
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('Image decode failed'))
  })
}

async function loadNextValidPhoto(myRunId: number): Promise<{ filename: string; url: string } | null> {
  if (filenames.length === 0) {
    const refreshed = await listRawArchivePhotos()
    if (disposed || myRunId !== runId || !refreshed.ok || refreshed.value.length === 0) {
      return null
    }
    filenames = refreshed.value
    currentIndex = -1
  }

  const maxAttempts = filenames.length
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (disposed || myRunId !== runId) return null

    let nextIdx = currentIndex + 1
    if (nextIdx >= filenames.length) {
      const refreshed = await listRawArchivePhotos()
      if (disposed || myRunId !== runId) return null
      if (!refreshed.ok || refreshed.value.length === 0) {
        return null
      }
      filenames = refreshed.value
      nextIdx = 0
    }
    currentIndex = nextIdx

    const candidate = filenames[currentIndex]
    if (!candidate) continue

    // Single photo in RAW archive: keep static without flickering to itself.
    if (filenames.length === 1 && candidate === currentDisplayedFilename) {
      return { filename: candidate, url: '' }
    }

    const res = await readRawArchivePhoto(candidate)
    if (disposed || myRunId !== runId) return null
    if (!res.ok) continue

    let blobUrl: string | null = null
    try {
      blobUrl = await decodeScaledBlobUrl(res.value)
      if (disposed || myRunId !== runId) {
        revokeUrl(blobUrl)
        return null
      }
      await preloadImage(blobUrl)
      if (disposed || myRunId !== runId) {
        revokeUrl(blobUrl)
        return null
      }
      return { filename: candidate, url: blobUrl }
    } catch {
      revokeUrl(blobUrl)
    }
  }

  return null
}

function transitionToUrl(nextUrl: string, myRunId: number): void {
  if (disposed || myRunId !== runId) {
    revokeUrl(nextUrl)
    return
  }

  const isFirstFrame = slotAUrl.value === null && slotBUrl.value === null
  if (isFirstFrame) {
    slotAUrl.value = nextUrl
    activeSlot.value = 'a'
    incomingSlot.value = 'a'
    isSlotAVisible.value = false
    window.requestAnimationFrame(() => {
      if (disposed || myRunId !== runId) return
      isSlotAVisible.value = true
    })
    return
  }

  const prevSlot = activeSlot.value
  const targetSlot: 'a' | 'b' = prevSlot === 'a' ? 'b' : 'a'

  if (fadeCleanupTimerId !== null) {
    window.clearTimeout(fadeCleanupTimerId)
    fadeCleanupTimerId = null
  }

  if (targetSlot === 'a') {
    revokeUrl(slotAUrl.value)
    slotAUrl.value = nextUrl
    isSlotAVisible.value = false
  } else {
    revokeUrl(slotBUrl.value)
    slotBUrl.value = nextUrl
    isSlotBVisible.value = false
  }

  // Incoming slot enters on z-10 from opacity-0 -> opacity-100 while outgoing stays opacity-100 on z-0 (zero dark dip).
  incomingSlot.value = targetSlot
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      if (disposed || myRunId !== runId) return
      if (targetSlot === 'a') {
        isSlotAVisible.value = true
      } else {
        isSlotBVisible.value = true
      }
    })
  })

  fadeCleanupTimerId = window.setTimeout(() => {
    fadeCleanupTimerId = null
    if (disposed || myRunId !== runId) return
    activeSlot.value = targetSlot
    if (prevSlot === 'a') {
      isSlotAVisible.value = false
      revokeUrl(slotAUrl.value)
      slotAUrl.value = null
    } else {
      isSlotBVisible.value = false
      revokeUrl(slotBUrl.value)
      slotBUrl.value = null
    }
  }, CLEANUP_AFTER_FADE_MS)
}

async function advanceSlide(myRunId: number): Promise<void> {
  const loaded = await loadNextValidPhoto(myRunId)
  if (disposed || myRunId !== runId) {
    if (loaded && loaded.url) {
      revokeUrl(loaded.url)
    }
    return
  }

  if (!loaded) {
    emit('dismiss')
    return
  }

  if (loaded.url) {
    currentDisplayedFilename = loaded.filename
    transitionToUrl(loaded.url, myRunId)
  }

  nextSlideTimerId = window.setTimeout(() => {
    nextSlideTimerId = null
    void advanceSlide(myRunId)
  }, SLIDE_DISPLAY_MS)
}

onMounted(() => {
  const myRunId = ++runId
  void advanceSlide(myRunId)
})

onUnmounted(() => {
  disposed = true
  runId += 1
  clearTimers()
  revokeUrl(slotAUrl.value)
  revokeUrl(slotBUrl.value)
  slotAUrl.value = null
  slotBUrl.value = null
})
</script>

<template>
  <div
    data-testid="fullscreen-slideshow"
    role="presentation"
    :class="[
      'fixed inset-0 z-[45] overflow-hidden select-none touch-none cursor-none',
      isDismissing ? 'bg-transparent' : 'bg-[#050811]',
    ]"
    @pointerdown.prevent.stop="handlePointerDown"
    @pointerup.prevent.stop="handlePointerRelease"
    @pointercancel.prevent.stop="handlePointerRelease"
    @mousedown.prevent.stop
    @click.prevent.stop
  >
    <div
      :class="[
        'relative h-full w-full transition-opacity duration-150',
        isDismissing ? 'opacity-0' : 'opacity-100',
      ]"
    >
      <img
        v-if="slotAUrl"
        :src="slotAUrl"
        alt=""
        draggable="false"
        :class="[
          'pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-700 ease-in-out',
          incomingSlot === 'a' ? 'z-10' : 'z-0',
          isSlotAVisible ? 'opacity-100' : 'opacity-0',
        ]"
      />
      <img
        v-if="slotBUrl"
        :src="slotBUrl"
        alt=""
        draggable="false"
        :class="[
          'pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-700 ease-in-out',
          incomingSlot === 'b' ? 'z-10' : 'z-0',
          isSlotBVisible ? 'opacity-100' : 'opacity-0',
        ]"
      />
    </div>
  </div>
</template>
