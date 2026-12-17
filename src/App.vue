<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import ChatPanel from './components/ChatPanel.vue'
import JdMatchModal from './components/JdMatchModal.vue'
import ProfileModal from './components/ProfileModal.vue'
import SettingsModal from './components/SettingsModal.vue'
import PetAvatar from './components/pet/PetAvatar.vue'
import { getWindowApi } from './ipc/window-api'
import { useApplicationsStore } from './stores/applications'
import { useChatStore } from './stores/chat'
import { usePetStore } from './stores/pet'
import { useSettingsStore } from './stores/settings'
import { useUserProfileStore } from './stores/userProfile'

/** 位移超过该像素才进入拖拽，低于则保留单击/双击。 */
const DRAG_THRESHOLD_PX = 5
/** 等待是否构成双击；避免双击穿透被两次单击开关对话抢走。 */
const CLICK_DELAY_MS = 280

const petStore = usePetStore()
const settingsStore = useSettingsStore()
const profileStore = useUserProfileStore()
const chatStore = useChatStore()
const appsStore = useApplicationsStore()
const { state: petState, isDocked, stateClass: petStateClass } = storeToRefs(petStore)

const passthrough = ref(false)
const dragging = ref(false)
/** 收纳边，用于把细条对齐到屏幕内可见侧。 */
const dockEdge = ref<'left' | 'right' | 'top' | 'bottom' | null>(null)
const chatOpen = ref(false)
const settingsOpen = ref(false)
const profileOpen = ref(false)
const jdMatchOpen = ref(false)

let unsubscribePassthrough: (() => void) | undefined
let unsubscribeSettings: (() => void) | undefined
let unsubscribeProfile: (() => void) | undefined
let unsubscribeDock: (() => void) | undefined
let unsubscribeTray: (() => void) | undefined
let lastPointerOverPet: boolean | null = null
let pressActive = false
let pressClientX = 0
let pressClientY = 0
let activePointerId: number | null = null
let suppressClickAfterDrag = false
let dragStartInFlight = false
let panelSyncInFlight = false
let pendingClickTimer: ReturnType<typeof setTimeout> | null = null

const petClass = computed(() => ({
  pet: true,
  [petStateClass.value]: true,
  'pet--docked': isDocked.value,
  'pet--dragging': dragging.value
}))

const stageClass = computed(() => ({
  'pet-stage--docked': isDocked.value,
  'pet-stage--chat': chatOpen.value,
  ...(dockEdge.value ? { [`pet-stage--dock-${dockEdge.value}`]: true } : {})
}))

const petTitle = computed(() => {
  if (isDocked.value) return '单击展开；拖出可恢复'
  if (chatOpen.value) return '单击关闭对话；流式中单击可停止；双击仍可切换穿透'
  return '单击打开对话；双击切换穿透；按住拖动；没入边缘松手收纳'
})

/** 取消单击延迟计时，避免与双击冲突。 */
function clearPendingClick(): void {
  if (pendingClickTimer === null) return
  clearTimeout(pendingClickTimer)
  pendingClickTimer = null
}

/** 单击桌宠：穿透模式下退出穿透，否则切换对话。 */
function handlePetSingleClick(): void {
  // 流式生成中再次单击桌宠：中断请求
  if (chatStore.streaming) {
    chatStore.stopStreaming()
    return
  }
  chatOpen.value = !chatOpen.value
}

/** 通知主进程展开/收起对话大窗尺寸。 */
async function syncChatPanelWindow(open: boolean): Promise<void> {
  const api = getWindowApi()
  if (!api?.setChatPanelOpen) return
  if (panelSyncInFlight) return
  panelSyncInFlight = true
  try {
    const result = await api.setChatPanelOpen(open)
    if (!result.ok) {
      console.error(result.error)
    }
  } finally {
    panelSyncInFlight = false
  }
}

watch(chatOpen, (open) => {
  void syncChatPanelWindow(open)
  if (!open) {
    settingsOpen.value = false
    profileOpen.value = false
    jdMatchOpen.value = false
    // 面板 v-if 卸载时 ChatBubble 未必能跑完 active=false，这里统一复位
    petStore.reset()
    return
  }
  if (petStore.state === 'idle' || petStore.state === 'error') {
    petStore.setState('listening')
  }
})

/** 同步指针是否在桌宠命中区，供穿透逻辑使用。 */
function syncPointerOverPet(over: boolean): void {
  const api = getWindowApi()
  if (!api) return
  if (lastPointerOverPet === over) return
  lastPointerOverPet = over
  api.setPointerOverPet(over)
}

/** 判断坐标是否落在可交互 UI（面板/桌宠）上。 */
function hitTestInteractive(clientX: number, clientY: number): boolean {
  const el = document.elementFromPoint(clientX, clientY)
  return Boolean(
    el?.closest('.pet, .chat-panel, .settings-modal, .profile-modal, .jd-match-modal')
  )
}

/** 窗口内移动时更新穿透命中状态。 */
function onWindowMouseMove(event: MouseEvent): void {
  if (dragging.value || pressActive) return
  if (chatOpen.value) {
    syncPointerOverPet(true)
    return
  }
  syncPointerOverPet(hitTestInteractive(event.clientX, event.clientY))
}

/** 开始拖拽桌宠窗口。 */
async function beginDrag(pointerId: number, target: HTMLElement): Promise<void> {
  const api = getWindowApi()
  if (dragging.value || dragStartInFlight || !api) return
  dragStartInFlight = true
  syncPointerOverPet(true)

  try {
    const result = await api.startWindowDrag()
    if (!result.ok) {
      console.error(result.error)
      return
    }
    if (!pressActive || (activePointerId !== null && activePointerId !== pointerId)) {
      await api.endWindowDrag()
      return
    }

    dragging.value = true
    suppressClickAfterDrag = true
    target.setPointerCapture(pointerId)
    document.body.classList.add('is-dragging')
    api.moveWindowDrag()
  } finally {
    dragStartInFlight = false
  }
}

/** 结束拖拽并交由主进程做贴边/钳位。 */
async function endDrag(): Promise<void> {
  pressActive = false

  if (activePointerId !== null) {
    const pet = document.querySelector('.pet') as HTMLElement | null
    if (pet?.hasPointerCapture(activePointerId)) {
      pet.releasePointerCapture(activePointerId)
    }
  }
  activePointerId = null

  if (!dragging.value) return

  dragging.value = false
  document.body.classList.remove('is-dragging')
  const result = await getWindowApi()?.endWindowDrag?.()
  if (result && !result.ok) {
    console.error(result.error)
  }
}

/** 桌宠指针按下：准备拖拽或点击判定。 */
function onPetPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  pressActive = true
  pressClientX = event.clientX
  pressClientY = event.clientY
  activePointerId = event.pointerId
  syncPointerOverPet(true)
}

/** 桌宠指针移动：超过阈值则进入拖拽。 */
function onPetPointerMove(event: PointerEvent): void {
  if (!pressActive || event.pointerId !== activePointerId) return

  if ((event.buttons & 1) === 0) {
    void endDrag()
    return
  }

  if (dragging.value) {
    getWindowApi()?.moveWindowDrag()
    return
  }

  const dx = event.clientX - pressClientX
  const dy = event.clientY - pressClientY
  if (dx * dx + dy * dy >= DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) {
    void beginDrag(event.pointerId, event.currentTarget as HTMLElement)
  }
}

/** 桌宠指针抬起：结束拖拽状态。 */
function onPetPointerUp(event: PointerEvent): void {
  if (activePointerId !== null && event.pointerId !== activePointerId) return
  void endDrag()
}

/** 桌宠单击：延迟触发以免吞掉双击。 */
function onPetClick(event: MouseEvent): void {
  if (suppressClickAfterDrag) {
    event.preventDefault()
    event.stopPropagation()
    suppressClickAfterDrag = false
    clearPendingClick()
    return
  }

  // 收纳态单击立即展开，不与双击穿透抢时机
  if (isDocked.value) {
    event.preventDefault()
    clearPendingClick()
    void getWindowApi()?.togglePetDock()
    return
  }

  event.preventDefault()
  clearPendingClick()
  // 延迟执行单击：若随后收到 dblclick，则取消，避免开/关对话误触
  pendingClickTimer = setTimeout(() => {
    pendingClickTimer = null
    handlePetSingleClick()
  }, CLICK_DELAY_MS)
}

/** 桌宠双击：打开/聚焦对话或退出穿透。 */
async function onPetDblClick(event: MouseEvent): Promise<void> {
  if (isDocked.value) return
  if (suppressClickAfterDrag || dragging.value) {
    event.preventDefault()
    suppressClickAfterDrag = false
    clearPendingClick()
    return
  }

  event.preventDefault()
  // 取消尚未触发的单击，保留双击穿透
  clearPendingClick()

  const api = getWindowApi()
  if (!api) {
    console.warn('桌宠 IPC 不可用（请打开 Electron 窗口，而不是浏览器预览）')
    return
  }

  const result = await api.toggleMousePassthrough()
  if (!result.ok) {
    console.error(result.error)
    return
  }
  passthrough.value = result.data.passthrough
  lastPointerOverPet = null
  syncPointerOverPet(true)
}

/** 关闭对话/设置等面板并收起大窗。 */
function closeChatPanel(): void {
  chatOpen.value = false
  settingsOpen.value = false
  profileOpen.value = false
  jdMatchOpen.value = false
  petStore.reset()
}

onMounted(() => {
  const api = getWindowApi()
  void settingsStore.hydrate()
  void profileStore.hydrate()
  void chatStore.hydrate()
  void appsStore.hydrate()
  window.addEventListener('mousemove', onWindowMouseMove)
  window.addEventListener('blur', () => {
    void endDrag()
  })
  unsubscribePassthrough = api?.onMousePassthroughChanged?.((payload) => {
    passthrough.value = payload.passthrough
    if (payload.passthrough) void endDrag()
  })
  unsubscribeSettings = api?.onSettingsChanged?.((payload) => {
    settingsStore.applyLocal(payload)
  })
  unsubscribeProfile = api?.onProfileChanged?.((payload) => {
    profileStore.applyLocal(payload)
  })
  unsubscribeDock = api?.onPetDockChanged?.((payload) => {
    dockEdge.value = payload.docked ? payload.edge : null
    petStore.adoptExternal(payload.docked ? 'docked' : 'idle')
    if (payload.docked) {
      closeChatPanel()
      petStore.reset()
    }
  })
  unsubscribeTray = api?.onTrayCommand?.((payload) => {
    if (payload.action === 'open-chat') {
      chatOpen.value = true
      settingsOpen.value = false
      return
    }
    if (payload.action === 'open-settings') {
      chatOpen.value = true
      settingsOpen.value = true
      return
    }
    if (payload.action === 'close-panels') {
      closeChatPanel()
    }
  })
})

onUnmounted(() => {
  window.removeEventListener('mousemove', onWindowMouseMove)
  document.body.classList.remove('is-dragging')
  clearPendingClick()
  unsubscribePassthrough?.()
  unsubscribeSettings?.()
  unsubscribeProfile?.()
  unsubscribeDock?.()
  unsubscribeTray?.()
  void endDrag()
  syncPointerOverPet(false)
  if (chatOpen.value) void syncChatPanelWindow(false)
})
</script>

<template>
  <div class="pet-stage" :class="stageClass">
    <!--
      整块可拖：位移超过阈值才进入拖拽；身体没入屏幕边缘足够深度后松手才收纳。
      移窗用主进程光标 + setBounds 固定尺寸，降低 DPI 飘移。
    -->
    <PetAvatar
      :class="petClass"
      :state="petState"
      :docked="isDocked"
      :dock-edge="dockEdge"
      :passthrough="passthrough"
      :dragging="dragging"
      :title="petTitle"
      @pointerdown="onPetPointerDown"
      @pointermove="onPetPointerMove"
      @pointerup="onPetPointerUp"
      @pointercancel="onPetPointerUp"
      @click.capture="onPetClick"
      @dblclick="onPetDblClick"
    />
  </div>

  <ChatPanel
    :open="chatOpen"
    @close="closeChatPanel"
    @open-settings="settingsOpen = true"
    @open-profile="profileOpen = true"
    @open-jd-match="jdMatchOpen = true"
  />
  <SettingsModal :open="settingsOpen" @close="settingsOpen = false" />
  <ProfileModal :open="profileOpen" @close="profileOpen = false" />
  <JdMatchModal
    :open="jdMatchOpen"
    @close="jdMatchOpen = false"
    @open-profile="profileOpen = true"
    @open-settings="settingsOpen = true"
  />
</template>

<style scoped>
.pet-stage {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  -webkit-app-region: no-drag;
}

/* 桌宠容器按 Pinia pet state 切换观感 */
:deep(.pet.pet--idle) {
  filter: none;
}

:deep(.pet.pet--listening) {
  filter: saturate(1.05);
}

:deep(.pet.pet--thinking) {
  animation: pet-thinking-pulse 1.4s ease-in-out infinite;
}

:deep(.pet.pet--error) {
  filter: grayscale(0.25) saturate(0.85);
}

:deep(.pet.pet--viewing-jd) {
  filter: saturate(1.12) hue-rotate(-8deg);
}

:deep(.pet.pet--happy) {
  filter: saturate(1.2) brightness(1.04);
  animation: pet-happy-bounce 0.9s ease-in-out 2;
}

@keyframes pet-thinking-pulse {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.03);
    opacity: 0.92;
  }
}

@keyframes pet-happy-bounce {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-6px);
  }
}

.pet-stage--docked {
  padding: 0;
}

/* 对话大窗：桌宠靠右上，下方留给 ChatPanel */
.pet-stage--chat {
  align-items: flex-start;
  justify-content: flex-end;
  padding: 8px 8px 0;
  height: 160px;
}

/* 整窗贴齐屏幕边，细条画在靠屏幕外缘的一侧；其余透明区可点击穿透 */
.pet-stage--dock-top {
  align-items: flex-start;
}

.pet-stage--dock-bottom {
  align-items: flex-end;
}

.pet-stage--dock-left {
  justify-content: flex-start;
}

.pet-stage--dock-right {
  justify-content: flex-end;
}
</style>
