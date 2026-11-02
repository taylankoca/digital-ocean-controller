import type { ScApi } from '../electron/preload'

declare global {
  interface Window {
    scApi: ScApi
  }
}

export {}
