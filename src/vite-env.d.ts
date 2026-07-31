import type { DoApi } from '../electron/preload'

declare global {
  interface Window {
    doApi: DoApi
  }
}

export {}
