import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const host = process.env.TAURI_DEV_HOST

function guardMockHardwareInProdBuild(isProdBuild: boolean, mockFlag: string | undefined): Plugin {
  const assertSafe = (): void => {
    if (isProdBuild && mockFlag === 'true') {
      throw new Error(
        'BŁĄD BEZPIECZEŃSTWA: Nie wolno budować produkcyjnego bundle z VITE_MOCK_HARDWARE=true!',
      )
    }
  }

  return {
    name: 'guard-mock-hardware-in-prod-build',
    configResolved() {
      assertSafe()
    },
    buildStart() {
      assertSafe()
    },
  }
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const mockFlag = env.VITE_MOCK_HARDWARE ?? process.env.VITE_MOCK_HARDWARE
  const isProdBuild = command === 'build'

  return {
    plugins: [guardMockHardwareInProdBuild(isProdBuild, mockFlag), vue(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    clearScreen: false,
    server: {
      port: 5173,
      strictPort: true,
      host: host || false,
      hmr: host
        ? {
            protocol: 'ws',
            host,
            port: 1421,
          }
        : undefined,
      watch: {
        ignored: ['**/src-tauri/**'],
      },
    },
    envPrefix: ['VITE_', 'TAURI_ENV_*'],
    build: {
      target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome111' : 'safari13',
      minify: !process.env.TAURI_ENV_DEBUG,
      sourcemap: !!process.env.TAURI_ENV_DEBUG,
    },
  }
})
