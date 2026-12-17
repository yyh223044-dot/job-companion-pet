import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

/**
 * 桌宠 UI 状态（与贴边收纳 docked 标志分离）。
 * viewing_jd / happy：JD 匹配场景；listening / thinking / error：对话场景。
 */
export type PetState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'error'
  | 'viewing_jd'
  | 'happy'

export const PET_STATE_CLASS: Record<PetState, string> = {
  idle: 'pet--idle',
  listening: 'pet--listening',
  thinking: 'pet--thinking',
  error: 'pet--error',
  viewing_jd: 'pet--viewing-jd',
  happy: 'pet--happy'
}

export const usePetStore = defineStore('pet', () => {
  const state = ref<PetState>('idle')
  /** 当前轮助手流式回复缓存，由 appendResponseChunk 追加。 */
  const responseText = ref('')
  /** 贴边收纳由主进程同步，不占用 PetState 枚举。 */
  const docked = ref(false)

  const isDocked = computed(() => docked.value)
  const stateClass = computed(() => PET_STATE_CLASS[state.value])

  /** 切换桌宠 UI 状态枚举。 */
  function setState(next: PetState): void {
    state.value = next
  }

  /** 回到待机并清空本轮流式回复缓存。 */
  function reset(): void {
    state.value = 'idle'
    responseText.value = ''
  }

  /** 追加本轮助手流式回复缓存。 */
  function appendResponseChunk(chunk: string): void {
    if (!chunk) return
    responseText.value += chunk
  }

  /** 清空本轮流式回复缓存。 */
  function clearResponseText(): void {
    responseText.value = ''
  }

  /** 设置贴边收纳标志（与主进程同步）。 */
  function setDocked(value: boolean): void {
    docked.value = value
  }

  /**
   * 主进程贴边/展开时同步收纳标志。
   * 展开后若不在思考/错误中，回到 listening 或 idle 由调用方决定；此处仅处理 docked。
   */
  function adoptExternal(next: 'docked' | 'idle'): void {
    if (next === 'docked') {
      docked.value = true
      return
    }
    docked.value = false
  }

  return {
    state,
    responseText,
    docked,
    isDocked,
    stateClass,
    setState,
    reset,
    appendResponseChunk,
    clearResponseText,
    setDocked,
    adoptExternal
  }
})
