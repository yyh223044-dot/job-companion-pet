/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

/**
 * 渲染进程的全局 Window 类型增强（供 Volar / vue-tsc 使用）。
 * 注意：不要在此文件顶层写 import，否则部分语言服务会把它当成模块文件，导致 ambient 合并失效。
 * 运行时请通过 getWindowApi() 访问，不要在 .vue 里直接写 window.api。
 */
interface Window {
  electron?: import('@electron-toolkit/preload').ElectronAPI
  api?: import('./ipc/pet-api').PetApi
}
