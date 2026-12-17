import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { AiChatConfig } from './chat'
import { getWindowApi } from '../ipc/window-api'

export type SettingsState = {
  alwaysOnTop: boolean
  opacity: number
  remindersEnabled: boolean
  noReplyDays: number
  aiBaseURL: string
  aiApiKey: string
  aiModel: string
}

const AI_LOCAL_STORAGE_KEY = 'job-companion-pet:ai-config'

const defaults: SettingsState = {
  alwaysOnTop: true,
  opacity: 1,
  remindersEnabled: false,
  noReplyDays: 7,
  aiBaseURL: 'https://api.openai.com/v1',
  aiApiKey: '',
  aiModel: 'gpt-4o-mini'
}

type AiLocalCache = {
  aiBaseURL: string
  aiApiKey: string
  aiModel: string
}

/** 从 localStorage 读取 AI 配置缓存（加速首屏）。 */
function readAiLocalCache(): Partial<AiLocalCache> | null {
  try {
    const raw = localStorage.getItem(AI_LOCAL_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AiLocalCache>
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** 把 AI 配置写入 localStorage 缓存。 */
function writeAiLocalCache(config: AiLocalCache): void {
  try {
    localStorage.setItem(AI_LOCAL_STORAGE_KEY, JSON.stringify(config))
  } catch (error) {
    console.error('写入 AI 配置到 localStorage 失败', error)
  }
}

export const useSettingsStore = defineStore('settings', () => {
  const alwaysOnTop = ref(defaults.alwaysOnTop)
  const opacity = ref(defaults.opacity)
  const remindersEnabled = ref(defaults.remindersEnabled)
  const noReplyDays = ref(defaults.noReplyDays)
  const aiBaseURL = ref(defaults.aiBaseURL)
  const aiApiKey = ref(defaults.aiApiKey)
  const aiModel = ref(defaults.aiModel)
  const ready = ref(false)

  /** 供 chat store 直接注入的 OpenAI 兼容配置。 */
  const aiChatConfig = computed<AiChatConfig>(() => ({
    baseURL: aiBaseURL.value,
    apiKey: aiApiKey.value,
    model: aiModel.value
  }))

  /** 把设置快照写入各 ref。 */
  function applyLocal(next: SettingsState): void {
    alwaysOnTop.value = next.alwaysOnTop
    opacity.value = next.opacity
    remindersEnabled.value = next.remindersEnabled
    noReplyDays.value = next.noReplyDays
    aiBaseURL.value = next.aiBaseURL
    aiApiKey.value = next.aiApiKey
    aiModel.value = next.aiModel
  }

  /** 主进程无密钥时用 localStorage 回填 AI 配置。 */
  function applyAiLocalCacheFallback(): void {
    const cached = readAiLocalCache()
    if (!cached) return
    if (typeof cached.aiBaseURL === 'string' && cached.aiBaseURL.trim()) {
      aiBaseURL.value = cached.aiBaseURL.trim()
    }
    if (typeof cached.aiApiKey === 'string') {
      aiApiKey.value = cached.aiApiKey
    }
    if (typeof cached.aiModel === 'string' && cached.aiModel.trim()) {
      aiModel.value = cached.aiModel.trim()
    }
  }

  /** 从主进程加载设置并可选回填本地缓存。 */
  async function hydrate(): Promise<void> {
    const api = getWindowApi()
    if (!api) {
      applyAiLocalCacheFallback()
      ready.value = true
      return
    }
    const result = await api.getSettings()
    if (!result.ok) {
      console.error(result.error)
      applyAiLocalCacheFallback()
      ready.value = true
      return
    }
    applyLocal(result.data)
    // Electron 无密钥时，用 localStorage 备选回填
    if (!result.data.aiApiKey) {
      applyAiLocalCacheFallback()
    }
    ready.value = true
  }

  /** 合并设置补丁：IPC 落盘，失败时写 localStorage。 */
  async function patch(partial: Partial<SettingsState>): Promise<void> {
    const nextAi: AiLocalCache = {
      aiBaseURL: partial.aiBaseURL ?? aiBaseURL.value,
      aiApiKey: partial.aiApiKey ?? aiApiKey.value,
      aiModel: partial.aiModel ?? aiModel.value
    }

    // 浏览器预览或 IPC 不可用时，仅写 localStorage
    const api = getWindowApi()
    if (!api) {
      if (partial.aiBaseURL !== undefined) aiBaseURL.value = partial.aiBaseURL
      if (partial.aiApiKey !== undefined) aiApiKey.value = partial.aiApiKey
      if (partial.aiModel !== undefined) aiModel.value = partial.aiModel
      if (partial.alwaysOnTop !== undefined) alwaysOnTop.value = partial.alwaysOnTop
      if (partial.opacity !== undefined) opacity.value = partial.opacity
      if (partial.remindersEnabled !== undefined) remindersEnabled.value = partial.remindersEnabled
      if (partial.noReplyDays !== undefined) noReplyDays.value = partial.noReplyDays
      writeAiLocalCache(nextAi)
      return
    }

    const result = await api.updateSettings(partial)
    if (!result.ok) {
      console.error(result.error)
      // IPC 失败时仍写入备选缓存，避免丢配置
      if (
        partial.aiBaseURL !== undefined ||
        partial.aiApiKey !== undefined ||
        partial.aiModel !== undefined
      ) {
        if (partial.aiBaseURL !== undefined) aiBaseURL.value = partial.aiBaseURL
        if (partial.aiApiKey !== undefined) aiApiKey.value = partial.aiApiKey
        if (partial.aiModel !== undefined) aiModel.value = partial.aiModel
        writeAiLocalCache(nextAi)
      }
      return
    }
    applyLocal(result.data)
    writeAiLocalCache({
      aiBaseURL: result.data.aiBaseURL,
      aiApiKey: result.data.aiApiKey,
      aiModel: result.data.aiModel
    })
  }

  return {
    alwaysOnTop,
    opacity,
    remindersEnabled,
    noReplyDays,
    aiBaseURL,
    aiApiKey,
    aiModel,
    aiChatConfig,
    ready,
    hydrate,
    patch,
    applyLocal
  }
})
