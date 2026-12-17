import { app, BrowserWindow, globalShortcut, ipcMain, nativeImage, screen, shell } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { IpcChannels } from '../channels'
import {
  appendApplication,
  deleteApplication,
  getApplicationCount,
  getApplications,
  getChatHistory,
  getProfile,
  getSettings,
  saveChatHistory,
  updateProfile,
  updateSettings,
  type AppSettings,
  type AppendApplicationInput,
  type ApplicationRecord,
  type ChatHistoryMessage,
  type UserProfile
} from '../store'
import {
  abortAllChatStreams,
  abortChatStream,
  completeChatOnce,
  startChatStream
} from './chat-proxy'
import { createAppTray, destroyAppTray, rebuildTrayMenu, type TrayHandlers } from './tray'

const PET_WIDTH = 160
const PET_HEIGHT = 160
/** 对话面板展开时的默认窗口尺寸（可再手动拉伸）。 */
const CHAT_WIDTH = 440
const CHAT_HEIGHT = 760
/** 对话大窗可拉伸下限，避免面板内容挤爆。 */
const CHAT_MIN_WIDTH = 360
const CHAT_MIN_HEIGHT = 520
/** 身体越过工作区边缘至少该像素才触发吸附收纳（约 1/4 体宽，靠近不收）。 */
const SNAP_IMMERSION_PX = Math.round(PET_WIDTH * 0.25)
const PASSTHROUGH_SHORTCUT = 'CommandOrControl+Shift+P'

type IpcOk<T> = { ok: true; data: T }
type IpcErr = { ok: false; error: string }
type IpcResult<T> = IpcOk<T> | IpcErr
type DockEdge = 'left' | 'right' | 'top' | 'bottom'
type Rect = { x: number; y: number; width: number; height: number }

let petWindow: BrowserWindow | null = null
let fullPassthrough = false
let pointerOverPet = false
let dragging = false
let dragOffsetX = 0
let dragOffsetY = 0
let docked = false
let dockEdge: DockEdge | null = null
let restoreBounds: Rect | null = null
/** 对话/设置面板是否占用大窗。 */
let chatPanelOpen = false
/** 本会话记住的对话窗尺寸，再次打开时复用。 */
let chatPanelSize: { width: number; height: number } = {
  width: CHAT_WIDTH,
  height: CHAT_HEIGHT
}
let resizingChatPanel = false
let resizeStartCursor = { x: 0, y: 0 }
let resizeStartBounds: Rect | null = null

/** 组装托盘回调：读写设置、穿透、收纳、唤起面板等。 */
function trayHandlers(): TrayHandlers {
  return {
    getPetWindow: () => petWindow,
    getSettings,
    getApplicationCount,
    setAlwaysOnTop: (value: boolean) => {
      applySettingsPatch({ alwaysOnTop: value })
    },
    setOpacity: (value: number) => {
      applySettingsPatch({ opacity: value })
    },
    togglePassthrough: () => {
      toggleFullPassthrough()
    },
    toggleDock: () => {
      void setChatPanelOpen(false)
      toggleDock()
    },
    revealPet: () => {
      revealPetWindow()
    },
    openChat: () => {
      openChatFromTray()
    },
    openSettings: () => {
      openSettingsFromTray()
    },
    quit: () => {
      app.quit()
    }
  }
}

/**
 * 拖拽移窗必须用记忆尺寸，禁止每帧 getBounds()。
 * Windows DPI 下 setBounds↔getBounds 会漂移，读实时宽高会导致越拖越大。
 */
function currentWindowSize(): { width: number; height: number } {
  return chatPanelOpen
    ? { width: chatPanelSize.width, height: chatPanelSize.height }
    : { width: PET_WIDTH, height: PET_HEIGHT }
}

/** 对话开/关时的尺寸约束；拉伸只走自定义把手，避免原生 resizable 与拖拽打架。 */
function applyChatWindowInteractive(open: boolean): void {
  if (!petWindow || petWindow.isDestroyed()) return
  petWindow.setResizable(false)
  if (open) {
    const display = screen.getDisplayMatching(petWindow.getBounds())
    const work = display.workArea
    petWindow.setMinimumSize(CHAT_MIN_WIDTH, CHAT_MIN_HEIGHT)
    petWindow.setMaximumSize(work.width, work.height)
    return
  }
  resizingChatPanel = false
  resizeStartBounds = null
  petWindow.setMinimumSize(PET_WIDTH, PET_HEIGHT)
  petWindow.setMaximumSize(PET_WIDTH, PET_HEIGHT)
}

/** 记住对话大窗尺寸，供再次打开与拖拽复用。 */
function rememberChatPanelSize(bounds: Rect): void {
  chatPanelSize = {
    width: Math.max(CHAT_MIN_WIDTH, Math.round(bounds.width)),
    height: Math.max(CHAT_MIN_HEIGHT, Math.round(bounds.height))
  }
}

/** 将矩形钳入所属显示器工作区，避免放大后冲出屏幕。 */
function clampRectToWorkArea(bounds: Rect): Rect {
  const display = screen.getDisplayMatching(bounds)
  const work = display.workArea
  const width = Math.min(bounds.width, work.width)
  const height = Math.min(bounds.height, work.height)
  const x = Math.min(Math.max(bounds.x, work.x), work.x + work.width - width)
  const y = Math.min(Math.max(bounds.y, work.y), work.y + work.height - height)
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height)
  }
}

/**
 * 以当前桌宠右下角为锚点向左上扩展，适合右下角场景；
 * 再钳回工作区，保证四边都不越界。
 */
function computeChatPanelBounds(from: Rect): Rect {
  const display = screen.getDisplayMatching(from)
  const work = display.workArea
  const width = Math.min(Math.max(chatPanelSize.width, CHAT_MIN_WIDTH), work.width)
  const height = Math.min(Math.max(chatPanelSize.height, CHAT_MIN_HEIGHT), work.height)
  const anchorRight = from.x + from.width
  const anchorBottom = from.y + from.height
  return clampRectToWorkArea({
    x: anchorRight - width,
    y: anchorBottom - height,
    width,
    height
  })
}

/** 向渲染进程发送托盘指令（开对话/设置/关面板）。 */
function sendTrayCommand(action: 'open-chat' | 'open-settings' | 'close-panels'): void {
  if (!petWindow || petWindow.isDestroyed()) return
  petWindow.webContents.send(IpcChannels.TRAY_COMMAND, { action })
}

/** 对话窗右下角拖拽拉伸：主进程读光标，避免 DPI 漂移。 */
function startChatPanelResize(): IpcResult<{ resizing: boolean }> {
  try {
    if (!petWindow || petWindow.isDestroyed()) {
      return { ok: false, error: '桌宠窗口不可用' }
    }
    if (!chatPanelOpen) {
      return { ok: false, error: '对话窗口未打开' }
    }
    const cursor = screen.getCursorScreenPoint()
    const bounds = petWindow.getBounds()
    resizeStartCursor = { x: cursor.x, y: cursor.y }
    // 宽高用记忆值，避免 DPI 漂移后的 getBounds 作为拉伸起点
    resizeStartBounds = {
      x: bounds.x,
      y: bounds.y,
      width: chatPanelSize.width,
      height: chatPanelSize.height
    }
    resizingChatPanel = true
    pointerOverPet = true
    syncIgnoreMouseEvents()
    return { ok: true, data: { resizing: true } }
  } catch (error) {
    resizingChatPanel = false
    resizeStartBounds = null
    const message = error instanceof Error ? error.message : '开始拉伸失败'
    return { ok: false, error: message }
  }
}

/** 根据光标位移更新对话窗宽高（自定义拉伸）。 */
function moveChatPanelResize(): void {
  if (!petWindow || petWindow.isDestroyed() || !resizingChatPanel || !resizeStartBounds) return

  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayMatching(resizeStartBounds)
  const work = display.workArea
  const rawWidth = resizeStartBounds.width + (cursor.x - resizeStartCursor.x)
  const rawHeight = resizeStartBounds.height + (cursor.y - resizeStartCursor.y)
  const width = Math.min(Math.max(Math.round(rawWidth), CHAT_MIN_WIDTH), work.width)
  const height = Math.min(Math.max(Math.round(rawHeight), CHAT_MIN_HEIGHT), work.height)

  const next = clampRectToWorkArea({
    x: resizeStartBounds.x,
    y: resizeStartBounds.y,
    width,
    height
  })
  rememberChatPanelSize(next)
  petWindow.setBounds(next)
}

/** 结束对话窗拉伸并固化记忆尺寸。 */
function endChatPanelResize(): IpcResult<{ resizing: boolean; width: number; height: number }> {
  try {
    resizingChatPanel = false
    if (petWindow && !petWindow.isDestroyed() && chatPanelOpen) {
      const bounds = petWindow.getBounds()
      const next = clampRectToWorkArea({
        x: bounds.x,
        y: bounds.y,
        width: chatPanelSize.width,
        height: chatPanelSize.height
      })
      petWindow.setBounds(next)
    }
    resizeStartBounds = null
    syncIgnoreMouseEvents()
    return {
      ok: true,
      data: {
        resizing: false,
        width: chatPanelSize.width,
        height: chatPanelSize.height
      }
    }
  } catch (error) {
    resizingChatPanel = false
    resizeStartBounds = null
    const message = error instanceof Error ? error.message : '结束拉伸失败'
    return { ok: false, error: message }
  }
}

/** 展开或收起对话大窗，同步尺寸与穿透。 */
function setChatPanelOpen(open: boolean): IpcResult<{ open: boolean }> {
  try {
    if (!petWindow || petWindow.isDestroyed()) {
      return { ok: false, error: '桌宠窗口不可用' }
    }

    if (open === chatPanelOpen) {
      return { ok: true, data: { open: chatPanelOpen } }
    }

    if (open) {
      if (docked) expandFromDock()
      if (fullPassthrough) setFullPassthrough(false)

      const current = petWindow.getBounds()
      const petSized = clampBoundsToWorkArea({
        x: current.x,
        y: current.y,
        width: PET_WIDTH,
        height: PET_HEIGHT
      })
      const next = computeChatPanelBounds(petSized)
      chatPanelOpen = true
      rememberChatPanelSize(next)
      applyChatWindowInteractive(true)
      // animate=true：macOS 平滑过渡；Windows 上可能瞬时完成，行为仍正确
      petWindow.setBounds(next, true)
      if (!petWindow.isVisible()) petWindow.show()
      else petWindow.showInactive()
      petWindow.moveTop()
      pointerOverPet = true
      syncIgnoreMouseEvents()
    } else {
      const current = petWindow.getBounds()
      rememberChatPanelSize(current)
      // 收起时贴住大窗右下角，保持桌宠视觉锚点
      const shrunk = clampBoundsToWorkArea({
        x: current.x + current.width - PET_WIDTH,
        y: current.y + current.height - PET_HEIGHT,
        width: PET_WIDTH,
        height: PET_HEIGHT
      })
      chatPanelOpen = false
      // 先缩到桌宠尺寸，再锁 min/max，避免最大尺寸约束抢先压扁大窗
      petWindow.setBounds(shrunk, true)
      applyChatWindowInteractive(false)
      syncIgnoreMouseEvents()
      // 主进程主动收起时同步关闭渲染层面板（托盘收纳等路径）
      sendTrayCommand('close-panels')
    }

    rebuildTrayMenu(trayHandlers())
    return { ok: true, data: { open: chatPanelOpen } }
  } catch (error) {
    const message = error instanceof Error ? error.message : '切换对话窗口失败'
    return { ok: false, error: message }
  }
}

/** 托盘唤起时只保证可见/展开收纳，不强制复位到右下角（避免与扩窗抢状态）。 */
function ensurePetVisibleForPanel(): void {
  if (!petWindow || petWindow.isDestroyed()) return
  if (docked) expandFromDock()
  if (!petWindow.isVisible()) petWindow.show()
  else petWindow.showInactive()
  petWindow.moveTop()
  applyWindowChrome(getSettings())
}

/** 托盘入口：确保可见后打开对话面板。 */
function openChatFromTray(): void {
  ensurePetVisibleForPanel()
  const result = setChatPanelOpen(true)
  if (!result.ok) {
    console.error(result.error)
    return
  }
  sendTrayCommand('open-chat')
}

/** 托盘入口：确保可见后打开设置面板。 */
function openSettingsFromTray(): void {
  ensurePetVisibleForPanel()
  const result = setChatPanelOpen(true)
  if (!result.ok) {
    console.error(result.error)
    return
  }
  sendTrayCommand('open-settings')
}

/** 计算主屏工作区右下角的桌宠默认位置。 */
function getBottomRightBounds(): { x: number; y: number; width: number; height: number } {
  const display = screen.getPrimaryDisplay()
  const workArea = display.workArea
  return {
    width: PET_WIDTH,
    height: PET_HEIGHT,
    x: Math.round(workArea.x + workArea.width - PET_WIDTH),
    y: Math.round(workArea.y + workArea.height - PET_HEIGHT)
  }
}

/** 广播鼠标穿透状态给渲染进程。 */
function notifyPassthroughChanged(): void {
  if (!petWindow || petWindow.isDestroyed()) return
  petWindow.webContents.send(IpcChannels.MOUSE_PASSTHROUGH_CHANGED, {
    passthrough: fullPassthrough
  })
}

/** 广播设置变更给渲染进程。 */
function notifySettingsChanged(settings: AppSettings): void {
  if (!petWindow || petWindow.isDestroyed()) return
  petWindow.webContents.send(IpcChannels.SETTINGS_CHANGED, settings)
}

/** 广播画像变更给渲染进程。 */
function notifyProfileChanged(profile: UserProfile): void {
  if (!petWindow || petWindow.isDestroyed()) return
  petWindow.webContents.send(IpcChannels.PROFILE_CHANGED, profile)
}

/** 合并画像补丁、落盘并通知渲染进程。 */
function applyProfilePatch(patch: Partial<UserProfile>): IpcResult<UserProfile> {
  try {
    const profile = updateProfile(patch)
    notifyProfileChanged(profile)
    return { ok: true, data: profile }
  } catch (error) {
    const message = error instanceof Error ? error.message : '保存画像失败'
    return { ok: false, error: message }
  }
}

/** 广播贴边收纳状态给渲染进程。 */
function notifyDockChanged(): void {
  if (!petWindow || petWindow.isDestroyed()) return
  petWindow.webContents.send(IpcChannels.PET_DOCK_CHANGED, {
    docked,
    edge: dockEdge
  })
}

/** 应用置顶层级与窗口透明度。 */
function applyWindowChrome(settings: AppSettings): void {
  if (!petWindow || petWindow.isDestroyed()) return
  // Windows 上用更高层级，减少被游戏/全屏窗盖住的概率
  if (settings.alwaysOnTop) {
    petWindow.setAlwaysOnTop(true, process.platform === 'win32' ? 'screen-saver' : 'floating')
  } else {
    petWindow.setAlwaysOnTop(false)
  }
  petWindow.setOpacity(settings.opacity)
}

/** 展开收纳、移回主屏右下角、强制显示并置顶。 */
function revealPetWindow(): void {
  if (!petWindow || petWindow.isDestroyed()) return
  const wasChatOpen = chatPanelOpen
  if (chatPanelOpen) {
    chatPanelOpen = false
    applyChatWindowInteractive(false)
  }
  if (docked) expandFromDock()
  const bounds = getBottomRightBounds()
  petWindow.setBounds(bounds, true)
  const settings = getSettings()
  applyWindowChrome(settings)
  if (!petWindow.isVisible()) petWindow.show()
  else petWindow.showInactive()
  petWindow.moveTop()
  if (wasChatOpen) sendTrayCommand('close-panels')
  rebuildTrayMenu(trayHandlers())
}

/** 合并设置补丁、更新窗体外观并通知。 */
function applySettingsPatch(patch: Partial<AppSettings>): IpcResult<AppSettings> {
  try {
    const settings = updateSettings(patch)
    applyWindowChrome(settings)
    notifySettingsChanged(settings)
    rebuildTrayMenu(trayHandlers())
    return { ok: true, data: settings }
  } catch (error) {
    const message = error instanceof Error ? error.message : '保存设置失败'
    return { ok: false, error: message }
  }
}

/**
 * 透明区域点击穿透；指针在桌宠上或拖拽中则接收命中。
 * 穿透模式下仍根据悬停回收命中，以便双击退出穿透。
 */
function syncIgnoreMouseEvents(): void {
  if (!petWindow || petWindow.isDestroyed()) return

  if (process.platform === 'darwin') {
    petWindow.setIgnoreMouseEvents(false)
    return
  }

  // 对话大窗期间始终接收命中，避免透明区误穿透导致面板点不到
  const ignore = !chatPanelOpen && !dragging && !pointerOverPet
  if (ignore) {
    petWindow.setIgnoreMouseEvents(true, { forward: true })
  } else {
    petWindow.setIgnoreMouseEvents(false)
  }
}

/** 开启或关闭全局鼠标穿透模式。 */
function setFullPassthrough(enabled: boolean): IpcResult<{ passthrough: boolean }> {
  try {
    if (!petWindow || petWindow.isDestroyed()) {
      return { ok: false, error: '桌宠窗口不可用' }
    }

    fullPassthrough = enabled
    if (fullPassthrough) {
      dragging = false
      pointerOverPet = false
    }
    syncIgnoreMouseEvents()
    notifyPassthroughChanged()
    return { ok: true, data: { passthrough: fullPassthrough } }
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知 IPC 错误'
    return { ok: false, error: message }
  }
}

/** 切换全局鼠标穿透开关。 */
function toggleFullPassthrough(): IpcResult<{ passthrough: boolean }> {
  return setFullPassthrough(!fullPassthrough)
}

/** 开始拖拽移窗：记录光标相对偏移。 */
function startWindowDrag(): IpcResult<{ dragging: boolean }> {
  try {
    if (!petWindow || petWindow.isDestroyed()) {
      return { ok: false, error: '桌宠窗口不可用' }
    }
    if (docked) {
      expandFromDock()
    }

    const cursor = screen.getCursorScreenPoint()
    const bounds = petWindow.getBounds()
    dragOffsetX = cursor.x - bounds.x
    dragOffsetY = cursor.y - bounds.y
    dragging = true
    pointerOverPet = true
    syncIgnoreMouseEvents()
    return { ok: true, data: { dragging: true } }
  } catch (error) {
    dragging = false
    const message = error instanceof Error ? error.message : '未知 IPC 错误'
    return { ok: false, error: message }
  }
}

/**
 * 主进程光标坐标 + 固定宽高 setBounds。
 * 避免渲染进程 screenX 在 DPI 缩放下降漂移，也避免 setPosition 在缩放≠100% 时改尺寸。
 */
function moveWindowDrag(): void {
  if (!petWindow || petWindow.isDestroyed() || !dragging) return
  const cursor = screen.getCursorScreenPoint()
  const size = currentWindowSize()
  petWindow.setBounds({
    x: Math.round(cursor.x - dragOffsetX),
    y: Math.round(cursor.y - dragOffsetY),
    width: size.width,
    height: size.height
  })
}

/**
 * 仅当身体越过工作区边缘达到没入阈值时才吸附；贴边靠近但不越界不收纳。
 * amount 为越界像素；角落多边同时达标时优先左右，避免底部压到托盘区。
 */
function detectSnapEdge(bounds: {
  x: number
  y: number
  width: number
  height: number
}): DockEdge | null {
  const display = screen.getDisplayMatching(bounds)
  const work = display.workArea
  const workRight = work.x + work.width
  const workBottom = work.y + work.height

  const overflows: { edge: DockEdge; amount: number }[] = [
    { edge: 'left', amount: work.x - bounds.x },
    { edge: 'right', amount: bounds.x + bounds.width - workRight },
    { edge: 'top', amount: work.y - bounds.y },
    { edge: 'bottom', amount: bounds.y + bounds.height - workBottom }
  ]

  const candidates = overflows.filter((item) => item.amount >= SNAP_IMMERSION_PX)
  if (candidates.length === 0) return null

  /** 在候选边中取越界量最大的一边 */
  const pickDeepest = (items: { edge: DockEdge; amount: number }[]): DockEdge =>
    items.reduce((best, cur) => (cur.amount > best.amount ? cur : best)).edge

  const horizontal = candidates.filter((item) => item.edge === 'left' || item.edge === 'right')
  if (horizontal.length > 0) return pickDeepest(horizontal)

  return pickDeepest(candidates)
}

/** 未触发收纳时，把窗口钳回工作区内，避免半压在任务栏上。 */
function clampBoundsToWorkArea(bounds: {
  x: number
  y: number
  width: number
  height: number
}): { x: number; y: number; width: number; height: number } {
  const display = screen.getDisplayMatching(bounds)
  const work = display.workArea
  return {
    x: Math.round(Math.min(Math.max(bounds.x, work.x), work.x + work.width - PET_WIDTH)),
    y: Math.round(Math.min(Math.max(bounds.y, work.y), work.y + work.height - PET_HEIGHT)),
    width: PET_WIDTH,
    height: PET_HEIGHT
  }
}

/**
 * 收纳时保持完整 PET 宽高，整窗贴齐屏幕物理边；渲染进程在外缘展示雫头部。
 * 不采用「悬出屏外」：Windows 会把顶部负 y 钳回 0，裁切若错位会空出一截。
 * 透明区域靠既有 setIgnoreMouseEvents(forward) + 命中检测穿透。
 */
function dockBoundsForEdge(
  edge: DockEdge,
  from: { x: number; y: number; width: number; height: number }
): { x: number; y: number; width: number; height: number } {
  const display = screen.getDisplayMatching(from)
  const area = display.bounds
  const centerY = Math.round(from.y + from.height / 2 - PET_HEIGHT / 2)
  const centerX = Math.round(from.x + from.width / 2 - PET_WIDTH / 2)
  /** 将 Y 钳入屏幕物理边界内 */
  const clampY = (y: number): number =>
    Math.min(Math.max(y, area.y), area.y + area.height - PET_HEIGHT)
  /** 将 X 钳入屏幕物理边界内 */
  const clampX = (x: number): number =>
    Math.min(Math.max(x, area.x), area.x + area.width - PET_WIDTH)

  switch (edge) {
    case 'left':
      return {
        x: area.x,
        y: clampY(centerY),
        width: PET_WIDTH,
        height: PET_HEIGHT
      }
    case 'right':
      return {
        x: area.x + area.width - PET_WIDTH,
        y: clampY(centerY),
        width: PET_WIDTH,
        height: PET_HEIGHT
      }
    case 'top':
      return {
        x: clampX(centerX),
        y: area.y,
        width: PET_WIDTH,
        height: PET_HEIGHT
      }
    case 'bottom':
      return {
        x: clampX(centerX),
        y: area.y + area.height - PET_HEIGHT,
        width: PET_WIDTH,
        height: PET_HEIGHT
      }
  }
}

/** 将桌宠窗口 setBounds 到给定矩形。 */
function applyPetWindowBounds(next: {
  x: number
  y: number
  width: number
  height: number
}): void {
  if (!petWindow || petWindow.isDestroyed()) return
  petWindow.setBounds(next)
}

/** 从贴边收纳展开，恢复收纳前位置。 */
function expandFromDock(): void {
  if (!petWindow || petWindow.isDestroyed() || !docked) return
  const fallback = getBottomRightBounds()
  const target = restoreBounds ?? fallback
  applyPetWindowBounds({
    x: target.x,
    y: target.y,
    width: PET_WIDTH,
    height: PET_HEIGHT
  })
  docked = false
  dockEdge = null
  restoreBounds = null
  notifyDockChanged()
}

/** 按指定边进入贴边收纳并记住还原位置。 */
function enterDock(edge: DockEdge): void {
  if (!petWindow || petWindow.isDestroyed()) return
  const current = petWindow.getBounds()
  // 展开时回到工作区内，避免恢复到半没入姿态
  restoreBounds = clampBoundsToWorkArea({
    x: current.x,
    y: current.y,
    width: PET_WIDTH,
    height: PET_HEIGHT
  })
  applyPetWindowBounds(dockBoundsForEdge(edge, current))
  docked = true
  dockEdge = edge
  notifyDockChanged()
}

/** 在展开与贴边收纳之间切换。 */
function toggleDock(): IpcResult<{ docked: boolean; edge: DockEdge | null }> {
  try {
    if (!petWindow || petWindow.isDestroyed()) {
      return { ok: false, error: '桌宠窗口不可用' }
    }
    if (docked) {
      expandFromDock()
    } else {
      const bounds = petWindow.getBounds()
      const edge = detectSnapEdge(bounds) ?? 'right'
      enterDock(edge)
    }
    return { ok: true, data: { docked, edge: dockEdge } }
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知 IPC 错误'
    return { ok: false, error: message }
  }
}

/** 结束拖拽：贴边检测、钳位或进入收纳。 */
function endWindowDrag(): IpcResult<{ dragging: boolean; docked: boolean }> {
  try {
    dragging = false
    if (petWindow && !petWindow.isDestroyed()) {
      const bounds = petWindow.getBounds()
      if (chatPanelOpen) {
        // 对话大窗移动后只钳位置，宽高用记忆值，避免 DPI 把 getBounds 写回后越变越大
        const next = clampRectToWorkArea({
          x: bounds.x,
          y: bounds.y,
          width: chatPanelSize.width,
          height: chatPanelSize.height
        })
        petWindow.setBounds(next, true)
      } else {
        const normalized = {
          x: bounds.x,
          y: bounds.y,
          width: PET_WIDTH,
          height: PET_HEIGHT
        }
        const edge = detectSnapEdge(normalized)
        if (edge) {
          enterDock(edge)
        } else {
          // 未达贴边阈值：钳回工作区，消除半没入任务栏/屏幕外的残留姿态
          petWindow.setBounds(clampBoundsToWorkArea(normalized))
        }
      }
    }
    syncIgnoreMouseEvents()
    return { ok: true, data: { dragging: false, docked } }
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知 IPC 错误'
    return { ok: false, error: message }
  }
}

/** 按平台初始化透明窗命中/按钮行为。 */
function applyTransparentWindowPlatformTweaks(win: BrowserWindow): void {
  if (process.platform === 'darwin') {
    win.setWindowButtonVisibility(false)
    win.setIgnoreMouseEvents(false)
    return
  }

  fullPassthrough = false
  pointerOverPet = false
  dragging = false
  win.setIgnoreMouseEvents(true, { forward: true })
}

/** 创建透明无边框桌宠主窗口并加载页面。 */
function createPetWindow(): void {
  const bounds = getBottomRightBounds()
  const settings = getSettings()

  petWindow = new BrowserWindow({
    ...bounds,
    show: false,
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: true,
    alwaysOnTop: settings.alwaysOnTop,
    opacity: settings.opacity,
    hasShadow: false,
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    ...(process.platform === 'win32' ? { thickFrame: false } : {}),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  applyTransparentWindowPlatformTweaks(petWindow)
  applyWindowChrome(settings)

  petWindow.on('maximize', () => {
    if (!petWindow || petWindow.isDestroyed()) return
    petWindow.unmaximize()
  })

  petWindow.on('ready-to-show', () => {
    revealPetWindow()
  })

  petWindow.on('closed', () => {
    petWindow = null
    pointerOverPet = false
    dragging = false
    resizingChatPanel = false
    resizeStartBounds = null
    chatPanelOpen = false
    docked = false
    dockEdge = null
    restoreBounds = null
  })

  petWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    petWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    petWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/** 注册主进程全部 IPC invoke/on 处理器。 */
function registerIpcHandlers(): void {
  ipcMain.handle(
    IpcChannels.TOGGLE_MOUSE_PASSTHROUGH,
    async (): Promise<IpcResult<{ passthrough: boolean }>> => toggleFullPassthrough()
  )

  ipcMain.on(IpcChannels.SET_POINTER_OVER_PET, (_event, over: unknown) => {
    if (!petWindow || petWindow.isDestroyed()) return
    if (typeof over !== 'boolean') return
    if (dragging) return
    if (pointerOverPet === over) return
    pointerOverPet = over
    syncIgnoreMouseEvents()
  })

  ipcMain.handle(
    IpcChannels.WINDOW_DRAG_START,
    async (): Promise<IpcResult<{ dragging: boolean }>> => startWindowDrag()
  )

  ipcMain.on(IpcChannels.WINDOW_DRAG_MOVE, () => {
    moveWindowDrag()
  })

  ipcMain.handle(
    IpcChannels.WINDOW_DRAG_END,
    async (): Promise<IpcResult<{ dragging: boolean; docked: boolean }>> => endWindowDrag()
  )

  ipcMain.handle(IpcChannels.GET_SETTINGS, async (): Promise<IpcResult<AppSettings>> => {
    try {
      return { ok: true, data: getSettings() }
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取设置失败'
      return { ok: false, error: message }
    }
  })

  ipcMain.handle(
    IpcChannels.UPDATE_SETTINGS,
    async (_event, patch: unknown): Promise<IpcResult<AppSettings>> => {
      try {
        if (!patch || typeof patch !== 'object') {
          return { ok: false, error: '设置参数无效' }
        }
        return applySettingsPatch(patch as Partial<AppSettings>)
      } catch (error) {
        const message = error instanceof Error ? error.message : '保存设置失败'
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(IpcChannels.GET_PROFILE, async (): Promise<IpcResult<UserProfile>> => {
    try {
      return { ok: true, data: getProfile() }
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取画像失败'
      return { ok: false, error: message }
    }
  })

  ipcMain.handle(
    IpcChannels.UPDATE_PROFILE,
    async (_event, patch: unknown): Promise<IpcResult<UserProfile>> => {
      try {
        if (!patch || typeof patch !== 'object') {
          return { ok: false, error: '画像参数无效' }
        }
        return applyProfilePatch(patch as Partial<UserProfile>)
      } catch (error) {
        const message = error instanceof Error ? error.message : '保存画像失败'
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    IpcChannels.GET_CHAT_HISTORY,
    async (): Promise<IpcResult<ChatHistoryMessage[]>> => {
      try {
        return { ok: true, data: getChatHistory() }
      } catch (error) {
        const message = error instanceof Error ? error.message : '读取对话历史失败'
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    IpcChannels.SAVE_CHAT_HISTORY,
    async (_event, messages: unknown): Promise<IpcResult<ChatHistoryMessage[]>> => {
      try {
        if (!Array.isArray(messages)) {
          return { ok: false, error: '对话历史参数无效' }
        }
        return { ok: true, data: saveChatHistory(messages as ChatHistoryMessage[]) }
      } catch (error) {
        const message = error instanceof Error ? error.message : '保存对话历史失败'
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    IpcChannels.GET_APPLICATIONS,
    async (): Promise<IpcResult<ApplicationRecord[]>> => {
      try {
        return { ok: true, data: getApplications() }
      } catch (error) {
        const message = error instanceof Error ? error.message : '读取投递记录失败'
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    IpcChannels.APPEND_APPLICATION,
    async (_event, payload: unknown): Promise<IpcResult<ApplicationRecord>> => {
      try {
        if (!payload || typeof payload !== 'object') {
          return { ok: false, error: '投递参数无效' }
        }
        const body = payload as Partial<AppendApplicationInput>
        const record = appendApplication({
          company: typeof body.company === 'string' ? body.company : '',
          jobTitle: typeof body.jobTitle === 'string' ? body.jobTitle : '',
          matchScore: typeof body.matchScore === 'number' ? body.matchScore : 0,
          jdSummary: typeof body.jdSummary === 'string' ? body.jdSummary : '',
          appliedAt: typeof body.appliedAt === 'string' ? body.appliedAt : undefined
        })
        rebuildTrayMenu(trayHandlers())
        return { ok: true, data: record }
      } catch (error) {
        const message = error instanceof Error ? error.message : '记录投递失败'
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    IpcChannels.DELETE_APPLICATION,
    async (_event, id: unknown): Promise<IpcResult<{ id: string; count: number }>> => {
      try {
        if (typeof id !== 'string' || !id.trim()) {
          return { ok: false, error: '投递 id 无效' }
        }
        const removed = deleteApplication(id)
        if (!removed) return { ok: false, error: '未找到该投递记录' }
        rebuildTrayMenu(trayHandlers())
        return { ok: true, data: { id: id.trim(), count: getApplicationCount() } }
      } catch (error) {
        const message = error instanceof Error ? error.message : '删除投递失败'
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    IpcChannels.TOGGLE_PET_DOCK,
    async (): Promise<IpcResult<{ docked: boolean; edge: DockEdge | null }>> => {
      if (chatPanelOpen) {
        setChatPanelOpen(false)
      }
      return toggleDock()
    }
  )

  ipcMain.handle(
    IpcChannels.SET_CHAT_PANEL_OPEN,
    async (_event, open: unknown): Promise<IpcResult<{ open: boolean }>> => {
      if (typeof open !== 'boolean') {
        return { ok: false, error: '对话面板参数无效' }
      }
      return setChatPanelOpen(open)
    }
  )

  ipcMain.handle(
    IpcChannels.CHAT_PANEL_RESIZE_START,
    async (): Promise<IpcResult<{ resizing: boolean }>> => startChatPanelResize()
  )

  ipcMain.on(IpcChannels.CHAT_PANEL_RESIZE_MOVE, () => {
    moveChatPanelResize()
  })

  ipcMain.handle(
    IpcChannels.CHAT_PANEL_RESIZE_END,
    async (): Promise<IpcResult<{ resizing: boolean; width: number; height: number }>> =>
      endChatPanelResize()
  )

  ipcMain.handle(IpcChannels.CHAT_STREAM_START, async (event, payload: unknown) =>
    startChatStream(event, payload)
  )

  ipcMain.on(IpcChannels.CHAT_STREAM_ABORT, (_event, requestId: unknown) => {
    abortChatStream(requestId)
  })

  ipcMain.handle(IpcChannels.CHAT_COMPLETE, async (_event, payload: unknown) =>
    completeChatOnce(payload)
  )
}

/** 注册全局快捷键（如切换穿透）。 */
function registerGlobalShortcuts(): void {
  const ok = globalShortcut.register(PASSTHROUGH_SHORTCUT, () => {
    toggleFullPassthrough()
  })
  if (!ok) {
    console.warn(`快捷键注册失败：${PASSTHROUGH_SHORTCUT}`)
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.job-companion-pet')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpcHandlers()
  registerGlobalShortcuts()
  createPetWindow()
  createAppTray(nativeImage.createFromPath(icon), trayHandlers())

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createPetWindow()
    }
  })
})

app.on('will-quit', () => {
  dragging = false
  abortAllChatStreams()
  globalShortcut.unregisterAll()
  destroyAppTray()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
