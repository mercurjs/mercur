declare const __BACKEND_URL__: string | undefined

interface ImportMetaEnv {
  readonly VITE_MERCUR_BACKEND_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
