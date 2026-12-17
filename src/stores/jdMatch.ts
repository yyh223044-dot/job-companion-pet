import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  matchJdWithProfile,
  type JdMatchResult
} from '../domain/jd/matchJD'
import type { AiChatConfig } from './chat'
import { useUserProfileStore } from './userProfile'

/**
 * 贴 JD 匹配：面板内粘贴 → 非流式 AI 分析 → 展示结构化结果。
 * 宠物态与记投递由 JdMatchModal 在分析前后驱动，避免 Store 耦合 UI。
 */
export const useJdMatchStore = defineStore('jdMatch', () => {
  const jdText = ref('')
  const result = ref<JdMatchResult | null>(null)
  const analyzing = ref(false)
  const error = ref<string | null>(null)

  const hasResult = computed(() => result.value !== null)
  const canAnalyze = computed(() => jdText.value.trim().length > 0 && !analyzing.value)

  /** 清空 JD 匹配错误提示。 */
  function clearError(): void {
    error.value = null
  }

  /** 写入 JD 匹配错误文案。 */
  function setError(message: string): void {
    error.value = message
  }

  /** 仅清空匹配结果与错误，保留 JD 文本。 */
  function resetResult(): void {
    result.value = null
    error.value = null
  }

  /** 清空 JD 文本、匹配结果与错误。 */
  function clearAll(): void {
    jdText.value = ''
    result.value = null
    error.value = null
  }

  /** 调用模型对照画像分析 JD，写入结构化结果。 */
  async function analyze(config: AiChatConfig): Promise<JdMatchResult | null> {
    const text = jdText.value.trim()
    if (!text || analyzing.value) return null

    const profileStore = useUserProfileStore()
    if (!profileStore.ready) await profileStore.hydrate()
    if (!profileStore.hasBasicProfile) {
      error.value = '请先在「画像」中填写并保存求职画像'
      return null
    }
    if (!config.baseURL.trim() || !config.apiKey.trim() || !config.model.trim()) {
      error.value = '请先在设置中配置 baseURL / apiKey / model'
      return null
    }

    analyzing.value = true
    error.value = null
    result.value = null

    try {
      const matched = await matchJdWithProfile(
        text,
        {
          targetRole: profileStore.targetRole,
          techStack: profileStore.techStack,
          years: profileStore.years,
          advantages: profileStore.advantages
        },
        config
      )
      result.value = matched
      return matched
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'JD 匹配失败'
      return null
    } finally {
      analyzing.value = false
    }
  }

  return {
    jdText,
    result,
    analyzing,
    error,
    hasResult,
    canAnalyze,
    clearError,
    setError,
    resetResult,
    clearAll,
    analyze
  }
})
