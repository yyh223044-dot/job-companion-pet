import type { ElectronAPI } from '@electron-toolkit/preload'
import type { PetApi } from '../../src/ipc/pet-api'

export type { PetApi }

declare global {
  interface Window {
    /** Electron 工具包预加载助手；浏览器预览下可能不存在。 */
    electron?: ElectronAPI
    /** 预加载脚本暴露的白名单接口；浏览器预览下可能不存在。 */
    api?: PetApi
  }
}

export {}
