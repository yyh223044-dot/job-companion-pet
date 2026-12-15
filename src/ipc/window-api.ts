import type { PetApi } from './pet-api'

export type { PetApi, DockPayload, PassthroughPayload, SettingsPayload, IpcResult } from './pet-api'

type WindowWithApi = { api?: PetApi }

/**
 * 读取预加载脚本暴露的白名单接口。
 * 非 Electron 环境（例如浏览器预览）时返回 undefined。
 * 使用独立类型加断言访问，不依赖 Window['api']，避免 Vetur 未合并全局增强时误报。
 */
export function getWindowApi(): PetApi | undefined {
  return (window as unknown as WindowWithApi).api
}
