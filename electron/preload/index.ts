import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { IpcChannels } from '../channels'

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

type PassthroughPayload = { passthrough: boolean }
type DockPayload = { docked: boolean; edge: 'left' | 'right' | 'top' | 'bottom' | null }

type SettingsPayload = {
  alwaysOnTop: boolean
  opacity: number
  remindersEnabled: boolean
  noReplyDays: number
  aiBaseURL: string
  aiApiKey: string
  aiModel: string
}

type ChatPanelPayload = { open: boolean }
type TrayCommandPayload = { action: 'open-chat' | 'open-settings' | 'close-panels' }

type UserProfilePayload = {
  targetRole: string
  techStack: string
  years: number | null
  advantages: string
  updatedAt: string
}

/** 渲染进程白名单接口，仅通过 contextBridge 暴露。 */
const api = {
  /** 切换全局鼠标穿透 */
  toggleMousePassthrough: (): Promise<IpcResult<PassthroughPayload>> =>
    ipcRenderer.invoke(IpcChannels.TOGGLE_MOUSE_PASSTHROUGH),

  /** 通知主进程指针是否悬停在桌宠命中区 */
  setPointerOverPet: (over: boolean): void => {
    ipcRenderer.send(IpcChannels.SET_POINTER_OVER_PET, over)
  },

  /** 开始拖拽移窗 */
  startWindowDrag: (): Promise<IpcResult<{ dragging: boolean }>> =>
    ipcRenderer.invoke(IpcChannels.WINDOW_DRAG_START),

  /** 拖拽过程中通知主进程跟手移动 */
  moveWindowDrag: (): void => {
    ipcRenderer.send(IpcChannels.WINDOW_DRAG_MOVE)
  },

  /** 结束拖拽（主进程做贴边/钳位） */
  endWindowDrag: (): Promise<IpcResult<{ dragging: boolean; docked: boolean }>> =>
    ipcRenderer.invoke(IpcChannels.WINDOW_DRAG_END),

  /** 读取应用设置 */
  getSettings: (): Promise<IpcResult<SettingsPayload>> =>
    ipcRenderer.invoke(IpcChannels.GET_SETTINGS),

  /** 合并更新应用设置 */
  updateSettings: (patch: Partial<SettingsPayload>): Promise<IpcResult<SettingsPayload>> =>
    ipcRenderer.invoke(IpcChannels.UPDATE_SETTINGS, patch),

  /** 读取求职画像 */
  getProfile: (): Promise<IpcResult<UserProfilePayload>> =>
    ipcRenderer.invoke(IpcChannels.GET_PROFILE),

  /** 合并更新求职画像 */
  updateProfile: (patch: Partial<UserProfilePayload>): Promise<IpcResult<UserProfilePayload>> =>
    ipcRenderer.invoke(IpcChannels.UPDATE_PROFILE, patch),

  /** 读取多轮对话历史 */
  getChatHistory: (): Promise<
    IpcResult<Array<{ id: string; role: 'user' | 'assistant'; content: string }>>
  > => ipcRenderer.invoke(IpcChannels.GET_CHAT_HISTORY),

  /** 整表覆盖保存对话历史 */
  saveChatHistory: (
    messages: Array<{ id: string; role: 'user' | 'assistant'; content: string }>
  ): Promise<IpcResult<Array<{ id: string; role: 'user' | 'assistant'; content: string }>>> =>
    ipcRenderer.invoke(IpcChannels.SAVE_CHAT_HISTORY, messages),

  /** 读取投递记录列表 */
  getApplications: (): Promise<
    IpcResult<
      Array<{
        id: string
        company: string
        jobTitle: string
        appliedAt: string
        matchScore: number
        jdSummary: string
      }>
    >
  > => ipcRenderer.invoke(IpcChannels.GET_APPLICATIONS),

  /** 追加一条投递记录 */
  appendApplication: (payload: {
    company: string
    jobTitle: string
    matchScore: number
    jdSummary: string
    appliedAt?: string
  }): Promise<
    IpcResult<{
      id: string
      company: string
      jobTitle: string
      appliedAt: string
      matchScore: number
      jdSummary: string
    }>
  > => ipcRenderer.invoke(IpcChannels.APPEND_APPLICATION, payload),

  /** 按 id 删除投递记录 */
  deleteApplication: (
    id: string
  ): Promise<IpcResult<{ id: string; count: number }>> =>
    ipcRenderer.invoke(IpcChannels.DELETE_APPLICATION, id),

  /** 切换贴边收纳 / 展开 */
  togglePetDock: (): Promise<IpcResult<DockPayload>> =>
    ipcRenderer.invoke(IpcChannels.TOGGLE_PET_DOCK),

  /** 请求主进程展开或收起对话大窗 */
  setChatPanelOpen: (open: boolean): Promise<IpcResult<ChatPanelPayload>> =>
    ipcRenderer.invoke(IpcChannels.SET_CHAT_PANEL_OPEN, open),

  /** 开始对话窗自定义拉伸 */
  startChatPanelResize: (): Promise<IpcResult<{ resizing: boolean }>> =>
    ipcRenderer.invoke(IpcChannels.CHAT_PANEL_RESIZE_START),

  /** 拉伸过程中通知主进程更新尺寸 */
  moveChatPanelResize: (): void => {
    ipcRenderer.send(IpcChannels.CHAT_PANEL_RESIZE_MOVE)
  },

  /** 结束对话窗拉伸 */
  endChatPanelResize: (): Promise<
    IpcResult<{ resizing: boolean; width: number; height: number }>
  > => ipcRenderer.invoke(IpcChannels.CHAT_PANEL_RESIZE_END),

  /** 启动主进程代理的流式对话 */
  startChatStream: (payload: {
    baseURL: string
    apiKey: string
    model: string
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
  }): Promise<IpcResult<{ requestId: string }>> =>
    ipcRenderer.invoke(IpcChannels.CHAT_STREAM_START, payload),

  /** 中止指定 requestId 的流式对话 */
  abortChatStream: (requestId: string): void => {
    ipcRenderer.send(IpcChannels.CHAT_STREAM_ABORT, requestId)
  },

  /** 主进程非流式一次性补全（简历/JD 等） */
  completeChat: (payload: {
    baseURL: string
    apiKey: string
    model: string
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
    temperature?: number
  }): Promise<IpcResult<{ content: string }>> =>
    ipcRenderer.invoke(IpcChannels.CHAT_COMPLETE, payload),

  /** 订阅鼠标穿透状态变化；返回取消订阅函数 */
  onMousePassthroughChanged: (listener: (payload: PassthroughPayload) => void): (() => void) => {
    /** 转发穿透状态 IPC 事件 */
    const handler = (_event: IpcRendererEvent, payload: PassthroughPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.MOUSE_PASSTHROUGH_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.MOUSE_PASSTHROUGH_CHANGED, handler)
    }
  },

  /** 订阅设置变更；返回取消订阅函数 */
  onSettingsChanged: (listener: (payload: SettingsPayload) => void): (() => void) => {
    /** 转发设置变更 IPC 事件 */
    const handler = (_event: IpcRendererEvent, payload: SettingsPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.SETTINGS_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.SETTINGS_CHANGED, handler)
    }
  },

  /** 订阅画像变更；返回取消订阅函数 */
  onProfileChanged: (listener: (payload: UserProfilePayload) => void): (() => void) => {
    /** 转发画像变更 IPC 事件 */
    const handler = (_event: IpcRendererEvent, payload: UserProfilePayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.PROFILE_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.PROFILE_CHANGED, handler)
    }
  },

  /** 订阅贴边收纳状态；返回取消订阅函数 */
  onPetDockChanged: (listener: (payload: DockPayload) => void): (() => void) => {
    /** 转发收纳状态 IPC 事件 */
    const handler = (_event: IpcRendererEvent, payload: DockPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.PET_DOCK_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.PET_DOCK_CHANGED, handler)
    }
  },

  /** 订阅托盘指令（开对话/设置/关面板）；返回取消订阅函数 */
  onTrayCommand: (listener: (payload: TrayCommandPayload) => void): (() => void) => {
    /** 转发托盘指令 IPC 事件 */
    const handler = (_event: IpcRendererEvent, payload: TrayCommandPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.TRAY_COMMAND, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.TRAY_COMMAND, handler)
    }
  },

  /** 订阅流式对话文本块；返回取消订阅函数 */
  onChatStreamChunk: (
    listener: (payload: { requestId: string; chunk: string }) => void
  ): (() => void) => {
    /** 转发流式 chunk IPC 事件 */
    const handler = (
      _event: IpcRendererEvent,
      payload: { requestId: string; chunk: string }
    ): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.CHAT_STREAM_CHUNK, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.CHAT_STREAM_CHUNK, handler)
    }
  },

  /** 订阅流式对话正常结束；返回取消订阅函数 */
  onChatStreamEnd: (listener: (payload: { requestId: string }) => void): (() => void) => {
    /** 转发流式结束 IPC 事件 */
    const handler = (_event: IpcRendererEvent, payload: { requestId: string }): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.CHAT_STREAM_END, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.CHAT_STREAM_END, handler)
    }
  },

  /** 订阅流式对话错误；返回取消订阅函数 */
  onChatStreamError: (
    listener: (payload: { requestId: string; error: string }) => void
  ): (() => void) => {
    /** 转发流式错误 IPC 事件 */
    const handler = (
      _event: IpcRendererEvent,
      payload: { requestId: string; error: string }
    ): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.CHAT_STREAM_ERROR, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.CHAT_STREAM_ERROR, handler)
    }
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-expect-error 关闭 contextIsolation 时的回退赋值
  window.electron = electronAPI
  // @ts-expect-error 关闭 contextIsolation 时的回退赋值
  window.api = api
}
