import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  parseResumeToProfile as parseResumeTextToProfile,
  type ResumeProfileDraft
} from '../domain/profile/parseResume'
import { getWindowApi } from '../ipc/window-api'
import type { UserProfilePayload } from '../ipc/pet-api'
import type { AiChatConfig } from './chat'

export type UserProfileState = UserProfilePayload

const PROFILE_LOCAL_STORAGE_KEY = 'job-companion-pet:user-profile'

const defaults: UserProfileState = {
  targetRole: '',
  techStack: '',
  years: null,
  advantages: '',
  updatedAt: ''
}

/** 从 localStorage 读取画像缓存。 */
function readLocalCache(): Partial<UserProfileState> | null {
  try {
    const raw = localStorage.getItem(PROFILE_LOCAL_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<UserProfileState>
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** 把画像写入 localStorage 缓存。 */
function writeLocalCache(profile: UserProfileState): void {
  try {
    localStorage.setItem(PROFILE_LOCAL_STORAGE_KEY, JSON.stringify(profile))
  } catch (error) {
    console.error('写入求职画像到 localStorage 失败', error)
  }
}

export const useUserProfileStore = defineStore('userProfile', () => {
  const targetRole = ref(defaults.targetRole)
  const techStack = ref(defaults.techStack)
  const years = ref<number | null>(defaults.years)
  const advantages = ref(defaults.advantages)
  const updatedAt = ref(defaults.updatedAt)
  const ready = ref(false)

  /** 是否已填写足以注入对话的最小画像（岗位或技术栈其一）。 */
  const hasBasicProfile = computed(
    () => Boolean(targetRole.value.trim() || techStack.value.trim() || advantages.value.trim())
  )

  const snapshot = computed<UserProfileState>(() => ({
    targetRole: targetRole.value,
    techStack: techStack.value,
    years: years.value,
    advantages: advantages.value,
    updatedAt: updatedAt.value
  }))

  /** 把画像快照写入各 ref。 */
  function applyLocal(next: UserProfileState): void {
    targetRole.value = next.targetRole
    techStack.value = next.techStack
    years.value = next.years
    advantages.value = next.advantages
    updatedAt.value = next.updatedAt
  }

  /** 主进程画像为空时用 localStorage 回填。 */
  function applyLocalCacheFallback(): void {
    const cached = readLocalCache()
    if (!cached) return
    applyLocal({
      targetRole: typeof cached.targetRole === 'string' ? cached.targetRole : defaults.targetRole,
      techStack: typeof cached.techStack === 'string' ? cached.techStack : defaults.techStack,
      years:
        typeof cached.years === 'number' || cached.years === null
          ? cached.years
          : defaults.years,
      advantages: typeof cached.advantages === 'string' ? cached.advantages : defaults.advantages,
      updatedAt: typeof cached.updatedAt === 'string' ? cached.updatedAt : defaults.updatedAt
    })
  }

  /** 从主进程加载画像并可选回填本地缓存。 */
  async function hydrate(): Promise<void> {
    const api = getWindowApi()
    if (!api?.getProfile) {
      applyLocalCacheFallback()
      ready.value = true
      return
    }

    const result = await api.getProfile()
    if (!result.ok) {
      console.error(result.error)
      applyLocalCacheFallback()
      ready.value = true
      return
    }

    applyLocal(result.data)
    if (!result.data.targetRole && !result.data.techStack) {
      applyLocalCacheFallback()
    }
    ready.value = true
  }

  /** 保存画像补丁到主进程（或本地回退）。 */
  async function save(partial: Partial<UserProfileState>): Promise<UserProfileState | null> {
    const nextLocal: UserProfileState = {
      targetRole: partial.targetRole ?? targetRole.value,
      techStack: partial.techStack ?? techStack.value,
      years: partial.years !== undefined ? partial.years : years.value,
      advantages: partial.advantages ?? advantages.value,
      updatedAt: partial.updatedAt ?? updatedAt.value
    }

    const api = getWindowApi()
    if (!api?.updateProfile) {
      applyLocal({ ...nextLocal, updatedAt: new Date().toISOString() })
      writeLocalCache(snapshot.value)
      return snapshot.value
    }

    const result = await api.updateProfile({
      targetRole: nextLocal.targetRole,
      techStack: nextLocal.techStack,
      years: nextLocal.years,
      advantages: nextLocal.advantages
    })

    if (!result.ok) {
      console.error(result.error)
      applyLocal({ ...nextLocal, updatedAt: new Date().toISOString() })
      writeLocalCache(snapshot.value)
      return null
    }

    applyLocal(result.data)
    writeLocalCache(result.data)
    return result.data
  }

  /**
   * 简历纯文本 → 可编辑画像草案（不自动落库，由 UI 填入表单供确认）。
   */
  async function parseResumeToProfile(
    text: string,
    config: AiChatConfig
  ): Promise<ResumeProfileDraft> {
    return parseResumeTextToProfile(text, config)
  }

  return {
    targetRole,
    techStack,
    years,
    advantages,
    updatedAt,
    ready,
    hasBasicProfile,
    snapshot,
    hydrate,
    save,
    applyLocal,
    parseResumeToProfile
  }
})
