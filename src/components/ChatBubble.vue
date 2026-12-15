<script setup lang="ts">
import { computed, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useChatStore, type ChatMessage } from '../stores/chat'
import { usePetStore } from '../stores/pet'

const props = defineProps<{
  /** 面板是否打开：打开时进入 listening */
  active: boolean
}>()

const chatStore = useChatStore()
const petStore = usePetStore()
const { messages, streaming, error } = storeToRefs(chatStore)
const { responseText, state: petState } = storeToRefs(petStore)

const isEmpty = computed(() => messages.value.length === 0)

/** 展示用内容：思考中的助手气泡优先用 pet store 的流式缓存。 */
function displayContent(message: ChatMessage, isLast: boolean): string {
  const liveAssistant =
    streaming.value &&
    isLast &&
    message.role === 'assistant' &&
    petState.value === 'thinking'

  if (liveAssistant) {
    return responseText.value || '…'
  }
  return message.content || (streaming.value && isLast ? '…' : '')
}

watch(
  () => props.active,
  (active) => {
    if (active) {
      if (petState.value === 'idle' || petState.value === 'error') {
        petStore.setState('listening')
      }
      return
    }
    // 关闭面板：中断流式并复位桌宠态
    if (streaming.value) chatStore.stopStreaming()
    petStore.reset()
  },
  { immediate: true }
)

watch(error, (value) => {
  if (!props.active) return
  if (value) petStore.setState('error')
})

watch(streaming, (value, was) => {
  if (!props.active) return
  if (value) {
    petStore.clearResponseText()
    petStore.setState('thinking')
    return
  }
  if (was && !error.value) {
    petStore.setState('listening')
  }
})

/**
 * 将 chat store 中最新助手消息的增量同步进 pet store。
 * 不在本组件维护本地流式 ref，一律走 appendResponseChunk。
 */
watch(
  () => {
    const last = messages.value[messages.value.length - 1]
    if (!last || last.role !== 'assistant') return ''
    return last.content
  },
  (content, previous) => {
    if (!props.active || !streaming.value) return
    if (petState.value !== 'thinking') return
    const prev = previous ?? ''
    if (content.startsWith(prev)) {
      const delta = content.slice(prev.length)
      if (delta) petStore.appendResponseChunk(delta)
      return
    }
    // 内容被整体替换时重置缓存再写入
    petStore.clearResponseText()
    if (content) petStore.appendResponseChunk(content)
  }
)
</script>

<template>
  <div class="chat-bubbles" role="log" aria-live="polite">
    <p v-if="isEmpty" class="chat-bubbles__empty">跟桌宠说点什么吧。先在设置里填好模型配置。</p>

    <div
      v-for="(message, index) in messages"
      :key="message.id"
      class="chat-bubble"
      :class="message.role === 'user' ? 'chat-bubble--user' : 'chat-bubble--assistant'"
    >
      <span class="chat-bubble__role">{{ message.role === 'user' ? '你' : '雫' }}</span>
      <p class="chat-bubble__text">
        {{ displayContent(message, index === messages.length - 1) }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.chat-bubbles {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.chat-bubbles__empty {
  margin: auto;
  max-width: 220px;
  text-align: center;
  font-size: 12px;
  line-height: 1.5;
  color: #6a7585;
}

.chat-bubble {
  max-width: 92%;
  padding: 8px 10px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.chat-bubble--user {
  align-self: flex-end;
  background: #e8f1fb;
  border-bottom-right-radius: 4px;
}

.chat-bubble--assistant {
  align-self: flex-start;
  background: #f3f4f6;
  border-bottom-left-radius: 4px;
}

.chat-bubble__role {
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.04em;
  color: #6a7585;
}

.chat-bubble__text {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  color: #1d2633;
}
</style>
