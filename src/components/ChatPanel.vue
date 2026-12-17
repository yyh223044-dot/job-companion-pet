<script setup lang="ts">
import { nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import ChatBubble from './ChatBubble.vue'
import { getWindowApi } from '../ipc/window-api'
import { useChatStore } from '../stores/chat'
import { usePetStore } from '../stores/pet'
import { useSettingsStore } from '../stores/settings'
import { useUserProfileStore } from '../stores/userProfile'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  openSettings: []
  openProfile: []
  openJdMatch: []
}>()

const chatStore = useChatStore()
const petStore = usePetStore()
const settingsStore = useSettingsStore()
const profileStore = useUserProfileStore()
const { messages, streaming, error } = storeToRefs(chatStore)
const { state: petState } = storeToRefs(petStore)
const { aiChatConfig } = storeToRefs(settingsStore)
const { hasBasicProfile } = storeToRefs(profileStore)

const draft = ref('')
const resizing = ref(false)
const panelBodyRef = useTemplateRef<HTMLElement>('panelBodyRef')
const inputRef = useTemplateRef<HTMLTextAreaElement>('inputRef')

/** 快捷提问：展示短标签，发送完整预设文案（依赖已保存画像，勿再索要字段） */
const QUICK_PROMPTS = [
  {
    label: '自我介绍',
    text: '请直接根据我的候选人画像，生成一段约 1 分钟的自我介绍口语稿。不要再询问我的岗位、技术栈或优势。'
  },
  {
    label: '面试题',
    text: '请直接根据我的候选人画像，出 3 道针对目标岗位的高频面试题，并附简要作答要点。不要再询问我的画像信息。'
  },
  {
    label: '离职话术',
    text: '请直接根据我的候选人画像，拟定一份积极向上的离职原因参考话术。不要再询问我的背景信息。'
  }
] as const

/** 将消息列表滚到底部。 */
async function scrollToBottom(): Promise<void> {
  await nextTick()
  const root = panelBodyRef.value
  const list = root?.querySelector('.chat-bubbles') as HTMLElement | null
  if (!list) return
  list.scrollTop = list.scrollHeight
  // 历史消息首屏布局后再滚一次，避免打开面板停在顶部
  requestAnimationFrame(() => {
    list.scrollTop = list.scrollHeight
  })
}

watch(
  () => [messages.value.length, messages.value.at(-1)?.content, streaming.value] as const,
  () => {
    void scrollToBottom()
  }
)

watch(
  () => props.open,
  (open) => {
    if (!open) {
      if (resizing.value) void onResizeEnd()
      return
    }
    void nextTick(() => inputRef.value?.focus())
    void scrollToBottom()
  }
)

/** 启动 hydrate 完成后若面板已开，补滚到底 */
watch(
  () => chatStore.ready,
  (ready) => {
    if (!ready || !props.open) return
    void scrollToBottom()
  }
)

/** 发送一条用户消息并触发流式回复。 */
async function dispatchSend(text: string): Promise<void> {
  const content = text.trim()
  if (!content || streaming.value) return
  // 发送前清本轮缓存并进入思考态（ChatBubble 也会随 streaming 同步）
  petStore.clearResponseText()
  petStore.setState('thinking')
  await chatStore.sendMessage(content, aiChatConfig.value)
  if (chatStore.error) {
    petStore.setState('error')
  } else if (props.open) {
    petStore.setState('listening')
  }
  void scrollToBottom()
}

/** 点击发送：提交输入框内容。 */
async function onSend(): Promise<void> {
  const text = draft.value
  if (!text.trim() || streaming.value) return
  draft.value = ''
  await dispatchSend(text)
}

/** 点击快捷提问并直接发送。 */
async function onQuickPrompt(text: string): Promise<void> {
  if (streaming.value) return
  if (!hasBasicProfile.value) {
    if (!profileStore.ready) await profileStore.hydrate()
  }
  if (!hasBasicProfile.value) {
    chatStore.setError('请先在「画像」中填写并保存求职画像，再使用快捷提问')
    emit('openProfile')
    return
  }
  draft.value = ''
  await dispatchSend(text)
}

/** 中止当前流式生成。 */
function onStop(): void {
  chatStore.stopStreaming()
  if (props.open) petStore.setState('listening')
}

/** 输入框快捷键：Enter 发送、Shift+Enter 换行。 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return
  if (event.shiftKey) return
  event.preventDefault()
  void onSend()
}

/** 清空对话历史。 */
function onClear(): void {
  if (streaming.value) chatStore.stopStreaming()
  chatStore.clearMessages()
  petStore.clearResponseText()
  if (props.open) petStore.setState('listening')
}

/** 拉伸过程中通知主进程更新窗口尺寸。 */
function onResizeMove(): void {
  if (!resizing.value) return
  getWindowApi()?.moveChatPanelResize?.()
}

/** 结束面板拉伸手势。 */
async function onResizeEnd(): Promise<void> {
  if (!resizing.value) return
  resizing.value = false
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  window.removeEventListener('pointercancel', onResizeEnd)
  await getWindowApi()?.endChatPanelResize?.()
}

/** 开始右下角自定义拉伸。 */
async function onResizePointerDown(event: PointerEvent): Promise<void> {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const api = getWindowApi()
  if (!api?.startChatPanelResize) return
  const result = await api.startChatPanelResize()
  if (!result.ok) return
  resizing.value = true
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeEnd)
  window.addEventListener('pointercancel', onResizeEnd)
}

onUnmounted(() => {
  if (resizing.value) void onResizeEnd()
})
</script>

<template>
  <Teleport to="body">
    <aside v-if="open" class="chat-panel" aria-label="桌宠对话">
      <header class="chat-panel__header">
        <div class="chat-panel__heading">
          <h2 class="chat-panel__title">对话</h2>
          <p class="chat-panel__subtitle">
            多轮上下文 · 流式回复
            <span class="chat-panel__pet-state">· {{ petState }}</span>
          </p>
        </div>
        <div class="chat-panel__actions">
          <button class="chat-icon-btn" type="button" title="贴 JD 匹配" @click="emit('openJdMatch')">
            贴JD
          </button>
          <button class="chat-icon-btn" type="button" title="求职画像" @click="emit('openProfile')">
            画像
          </button>
          <button class="chat-icon-btn" type="button" title="模型设置" @click="emit('openSettings')">
            设置
          </button>
          <button class="chat-icon-btn" type="button" title="清空会话" @click="onClear">清空</button>
          <button class="chat-icon-btn" type="button" title="关闭面板" @click="emit('close')">关闭</button>
        </div>
      </header>

      <div ref="panelBodyRef" class="chat-panel__body">
        <ChatBubble :active="open" />
      </div>

      <p v-if="error" class="chat-panel__error">{{ error }}</p>

      <footer class="chat-panel__composer">
        <div class="chat-panel__status" aria-live="polite">
          <span v-if="petState === 'thinking'" class="chat-panel__thinking">思考中…</span>
          <span v-else-if="petState === 'error'" class="chat-panel__error-hint">出错了，可重试发送</span>
          <span v-else class="chat-panel__hint">Enter 发送 · Shift+Enter 换行</span>
        </div>

        <div class="chat-panel__quick" aria-label="快捷提问">
          <button
            v-for="item in QUICK_PROMPTS"
            :key="item.label"
            class="chat-chip"
            type="button"
            :disabled="streaming"
            :title="item.text"
            @click="onQuickPrompt(item.text)"
          >
            {{ item.label }}
          </button>
        </div>

        <textarea
          ref="inputRef"
          v-model="draft"
          class="chat-panel__input"
          rows="2"
          :disabled="streaming"
          placeholder="输入消息…"
          @keydown="onKeydown"
        />

        <div class="chat-panel__toolbar">
          <button
            v-if="streaming"
            class="chat-btn chat-btn--danger"
            type="button"
            @click="onStop"
          >
            停止
          </button>
          <button
            class="chat-btn chat-btn--primary"
            type="button"
            :disabled="streaming || !draft.trim()"
            @click="onSend"
          >
            发送
          </button>
        </div>
      </footer>

      <div
        class="chat-panel__resize"
        role="presentation"
        title="拖拽调整窗口大小"
        @pointerdown="onResizePointerDown"
      />
    </aside>
  </Teleport>
</template>

<style scoped>
.chat-panel {
  --chat-ink: #1d2633;
  --chat-muted: #6a7585;
  --chat-line: rgba(28, 36, 48, 0.1);
  --chat-bg: #f8fafc;

  position: fixed;
  left: 10px;
  right: 10px;
  /* 顶部留给桌宠，其余高度都给对话区，随窗口拉伸自适应 */
  top: 148px;
  bottom: 10px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  width: auto;
  height: auto;
  min-height: 0;
  border-radius: 16px;
  background: var(--chat-bg);
  border: 1px solid rgba(28, 36, 48, 0.08);
  /* 柔和扩散阴影：贴近面 + 环境光，避免硬边直角感 */
  box-shadow:
    0 2px 6px rgba(15, 23, 42, 0.04);
  color: var(--chat-ink);
  overflow: hidden;
  box-sizing: border-box;
  font-family: 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.chat-panel__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px 8px;
  border-bottom: 1px solid var(--chat-line);
  flex: none;
}

.chat-panel__title {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
}

.chat-panel__subtitle {
  margin: 2px 0 0;
  font-size: 11px;
  color: var(--chat-muted);
}

.chat-panel__pet-state {
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.chat-panel__actions {
  display: flex;
  gap: 4px;
  flex: none;
}

.chat-icon-btn {
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--chat-muted);
  font-size: 12px;
  cursor: pointer;
}

.chat-icon-btn:hover {
  background: rgba(28, 36, 48, 0.05);
  color: var(--chat-ink);
}

.chat-panel__body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.chat-panel__error {
  margin: 0;
  padding: 0 12px 8px;
  font-size: 12px;
  color: #a33b3b;
}

.chat-panel__composer {
  padding: 8px 12px 10px;
  border-top: 1px solid var(--chat-line);
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: none;
}

.chat-panel__resize {
  position: absolute;
  right: 2px;
  bottom: 2px;
  width: 18px;
  height: 18px;
  cursor: nwse-resize;
  z-index: 5;
  touch-action: none;
  -webkit-app-region: no-drag;
}

.chat-panel__resize::before {
  content: '';
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 10px;
  height: 10px;
  background:
    linear-gradient(
      135deg,
      transparent 0 46%,
      rgba(28, 36, 48, 0.28) 46% 54%,
      transparent 54% 100%
    ),
    linear-gradient(
      135deg,
      transparent 0 68%,
      rgba(28, 36, 48, 0.22) 68% 76%,
      transparent 76% 100%
    );
  pointer-events: none;
}

.chat-panel__status {
  min-height: 16px;
  font-size: 11px;
  color: var(--chat-muted);
}

.chat-panel__thinking {
  color: #2f6f9f;
}

.chat-panel__error-hint {
  color: #a33b3b;
}

.chat-panel__quick {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chat-chip {
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(28, 36, 48, 0.12);
  background: #fff;
  color: #3a4656;
  font-size: 11px;
  cursor: pointer;
}

.chat-chip:hover:not(:disabled) {
  border-color: rgba(40, 110, 180, 0.4);
  background: #eef4fa;
  color: #1d2633;
}

.chat-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.chat-panel__input {
  width: 100%;
  resize: none;
  border-radius: 10px;
  border: 1px solid var(--chat-line);
  background: #fff;
  color: var(--chat-ink);
  font: inherit;
  font-size: 13px;
  line-height: 1.45;
  padding: 8px 10px;
  outline: none;
  box-sizing: border-box;
}

.chat-panel__input:focus {
  border-color: rgba(40, 110, 180, 0.45);
  box-shadow: 0 0 0 3px rgba(40, 110, 180, 0.1);
}

.chat-panel__input:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.chat-panel__toolbar {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.chat-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 13px;
  cursor: pointer;
}

.chat-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.chat-btn--primary {
  background: #1f2a37;
  color: #f5f7fa;
}

.chat-btn--primary:hover:not(:disabled) {
  background: #2b3848;
}

.chat-btn--danger {
  background: #fff;
  border-color: rgba(163, 59, 59, 0.28);
  color: #a33b3b;
}

.chat-btn--danger:hover {
  background: rgba(163, 59, 59, 0.06);
}
</style>
