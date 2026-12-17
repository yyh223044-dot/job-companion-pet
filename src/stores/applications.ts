import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { ApplicationPayload } from '../ipc/pet-api'
import { getWindowApi } from '../ipc/window-api'
import {
  resolveRecordLabels,
  summarizeJdText,
  type JdMatchResult
} from '../domain/jd/matchJD'

/** 轻量投递列表：仅追加与计数，不做看板 CRUD。 */
export const useApplicationsStore = defineStore('applications', () => {
  const items = ref<ApplicationPayload[]>([])
  const ready = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)

  const count = computed(() => items.value.length)

  /** 从主进程加载投递列表到本地状态。 */
  async function hydrate(): Promise<void> {
    const api = getWindowApi()
    if (!api?.getApplications) {
      ready.value = true
      return
    }

    const result = await api.getApplications()
    if (!result.ok) {
      console.error(result.error)
      ready.value = true
      return
    }

    items.value = result.data
    ready.value = true
  }

  /**
   * 从当前 JD 匹配结果追加一条投递记录。
   * 可传入用户手改的公司/岗位；保存前再做非空与「未识别」兜底。
   */
  async function recordFromMatch(
    match: JdMatchResult,
    jdText: string,
    overrides?: { company?: string; jobTitle?: string }
  ): Promise<ApplicationPayload | null> {
    const api = getWindowApi()
    if (!api?.appendApplication) {
      error.value = '投递通道不可用，请重启应用后重试'
      return null
    }
    if (saving.value) return null

    const labels = resolveRecordLabels(
      overrides?.company ?? match.company,
      overrides?.jobTitle ?? match.jobTitle,
      jdText
    )

    saving.value = true
    error.value = null
    try {
      const result = await api.appendApplication({
        company: labels.company,
        jobTitle: labels.jobTitle,
        matchScore: match.matchScore,
        jdSummary: summarizeJdText(jdText, 200),
        appliedAt: new Date().toISOString()
      })
      if (!result.ok) {
        error.value = result.error
        return null
      }
      items.value = [...items.value, result.data]
      return result.data
    } catch (err) {
      error.value = err instanceof Error ? err.message : '记录投递失败'
      return null
    } finally {
      saving.value = false
    }
  }

  /** 按 id 删除一条投递并同步本地列表。 */
  async function removeById(id: string): Promise<boolean> {
    const target = id.trim()
    if (!target) return false
    const api = getWindowApi()
    if (!api?.deleteApplication) {
      error.value = '删除通道不可用，请重启应用后重试'
      return false
    }

    error.value = null
    const result = await api.deleteApplication(target)
    if (!result.ok) {
      error.value = result.error
      return false
    }
    items.value = items.value.filter((item) => item.id !== result.data.id)
    return true
  }

  return {
    items,
    ready,
    saving,
    error,
    count,
    hydrate,
    recordFromMatch,
    removeById
  }
})
