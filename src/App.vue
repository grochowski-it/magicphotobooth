<script setup lang="ts">
import { onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { CameraIcon, CheckCircle2Icon, RefreshCwIcon } from '@lucide/vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { useBoothStore } from '@/stores/booth'

const boothStore = useBoothStore()
const { backendStatus, isBackendReady } = storeToRefs(boothStore)
const { verifyBackend } = boothStore

onMounted(() => {
  void verifyBackend()
})
</script>

<template>
  <main class="min-h-screen bg-background text-foreground flex items-center justify-center p-8">
    <Card class="w-full max-w-2xl">
      <CardHeader class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-4">
          <Badge variant="brand">
            <CameraIcon data-icon="inline-start" />
            Magiczny Moment Event
          </Badge>
          <Badge v-if="isBackendReady" variant="success">
            <CheckCircle2Icon data-icon="inline-start" />
            Tauri 2.0 gotowy
          </Badge>
          <Badge v-else variant="outline">
            {{ backendStatus.kind === 'error' ? 'Tryb podglądu przeglądarki' : 'Łączenie z backendem' }}
          </Badge>
        </div>
        <CardTitle>
          <h1 class="text-3xl font-semibold text-display-gold">
            MagicPhotobooth MVP
          </h1>
        </CardTitle>
        <CardDescription>
          Szkielet Krok 3: Tauri 2.0, Vue 3, TypeScript, Tailwind CSS v4 i shadcn-vue (Lora + Midnight Navy).
        </CardDescription>
      </CardHeader>

      <CardContent class="flex flex-col gap-4 text-sm text-muted-foreground">
        <div class="rounded-xl bg-surface-deep p-4 border border-border flex flex-col gap-2 tabular-nums">
          <div class="flex items-center justify-between">
            <span>Format docelowy instalatora</span>
            <span class="text-foreground">.msi (offlineInstaller)</span>
          </div>
          <div class="flex items-center justify-between">
            <span>Status IPC Rust</span>
            <span class="text-foreground">
              {{
                backendStatus.kind === 'ready'
                  ? `Aktywny (v${backendStatus.appVersion})`
                  : backendStatus.kind === 'error'
                    ? backendStatus.message
                    : 'Sprawdzanie'
              }}
            </span>
          </div>
        </div>
      </CardContent>

      <CardFooter class="flex items-center justify-end gap-4 pb-4">
        <Button size="lg" @click="verifyBackend">
          <RefreshCwIcon data-icon="inline-start" />
          Sprawdź IPC
        </Button>
      </CardFooter>
    </Card>
  </main>
</template>
