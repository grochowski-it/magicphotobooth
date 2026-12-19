<script setup lang="ts">
withDefaults(
  defineProps<{
    insetClass?: string
    sizeClass?: string
  }>(),
  {
    insetClass: 'inset-6',
    sizeClass: 'size-7',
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
