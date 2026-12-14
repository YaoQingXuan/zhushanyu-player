/// <reference types="vite/client" />

import type { AetherAPI } from '../../shared/types'

declare global {
  interface Window {
    aetherAPI: AetherAPI
  }
}

export {}
