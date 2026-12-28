import type { PirtenApi } from './index'

declare global {
  interface Window {
    pirtenApi: PirtenApi
  }
}

export {}
