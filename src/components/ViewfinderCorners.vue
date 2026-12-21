<script setup lang="ts">
withDefaults(
  defineProps<{
    insetClass?: string
    sizeClass?: string
  }>(),
  {
    insetClass: 'inset-[clamp(0.75rem,2.2vmin,2rem)]',
    sizeClass: 'size-[clamp(1.25rem,2.8vmin,2.5rem)]',
  },
)
</script>

<template>
  <div aria-hidden="true" :class="['pointer-events-none absolute', insetClass]">
    <span :class="['absolute top-0 left-0 border-t border-l border-primary/50', sizeClass]" />
    <span :class="['absolute top-0 right-0 border-t border-r border-primary/50', sizeClass]" />
    <span :class="['absolute bottom-0 left-0 border-b border-l border-primary/50', sizeClass]" />
    <span :class="['absolute bottom-0 right-0 border-b border-r border-primary/50', sizeClass]" />
  </div>
</template>
