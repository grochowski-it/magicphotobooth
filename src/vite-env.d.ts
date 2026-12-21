/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MOCK_HARDWARE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
