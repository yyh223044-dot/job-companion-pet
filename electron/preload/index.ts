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
  toggleMousePassthrough: (): Promise<IpcResult<PassthroughPayload>> =>
    ipcRenderer.invoke(IpcChannels.TOGGLE_MOUSE_PASSTHROUGH),

  setPointerOverPet: (over: boolean): void => {
    ipcRenderer.send(IpcChannels.SET_POINTER_OVER_PET, over)
  },

  startWindowDrag: (): Promise<IpcResult<{ dragging: boolean }>> =>
    ipcRenderer.invoke(IpcChannels.WINDOW_DRAG_START),

  moveWindowDrag: (): void => {
    ipcRenderer.send(IpcChannels.WINDOW_DRAG_MOVE)
  },

  endWindowDrag: (): Promise<IpcResult<{ dragging: boolean; docked: boolean }>> =>
    ipcRenderer.invoke(IpcChannels.WINDOW_DRAG_END),

  getSettings: (): Promise<IpcResult<SettingsPayload>> =>
    ipcRenderer.invoke(IpcChannels.GET_SETTINGS),

  updateSettings: (patch: Partial<SettingsPayload>): Promise<IpcResult<SettingsPayload>> =>
    ipcRenderer.invoke(IpcChannels.UPDATE_SETTINGS, patch),

  getProfile: (): Promise<IpcResult<UserProfilePayload>> =>
    ipcRenderer.invoke(IpcChannels.GET_PROFILE),

  updateProfile: (patch: Partial<UserProfilePayload>): Promise<IpcResult<UserProfilePayload>> =>
    ipcRenderer.invoke(IpcChannels.UPDATE_PROFILE, patch),

  getChatHistory: (): Promise<
    IpcResult<Array<{ id: string; role: 'user' | 'assistant'; content: string }>>
  > => ipcRenderer.invoke(IpcChannels.GET_CHAT_HISTORY),

  saveChatHistory: (
    messages: Array<{ id: string; role: 'user' | 'assistant'; content: string }>
  ): Promise<IpcResult<Array<{ id: string; role: 'user' | 'assistant'; content: string }>>> =>
    ipcRenderer.invoke(IpcChannels.SAVE_CHAT_HISTORY, messages),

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

  deleteApplication: (
    id: string
  ): Promise<IpcResult<{ id: string; count: number }>> =>
    ipcRenderer.invoke(IpcChannels.DELETE_APPLICATION, id),

  togglePetDock: (): Promise<IpcResult<DockPayload>> =>
    ipcRenderer.invoke(IpcChannels.TOGGLE_PET_DOCK),

  setChatPanelOpen: (open: boolean): Promise<IpcResult<ChatPanelPayload>> =>
    ipcRenderer.invoke(IpcChannels.SET_CHAT_PANEL_OPEN, open),

  startChatPanelResize: (): Promise<IpcResult<{ resizing: boolean }>> =>
    ipcRenderer.invoke(IpcChannels.CHAT_PANEL_RESIZE_START),

  moveChatPanelResize: (): void => {
    ipcRenderer.send(IpcChannels.CHAT_PANEL_RESIZE_MOVE)
  },

  endChatPanelResize: (): Promise<
    IpcResult<{ resizing: boolean; width: number; height: number }>
  > => ipcRenderer.invoke(IpcChannels.CHAT_PANEL_RESIZE_END),

  startChatStream: (payload: {
    baseURL: string
    apiKey: string
    model: string
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
  }): Promise<IpcResult<{ requestId: string }>> =>
    ipcRenderer.invoke(IpcChannels.CHAT_STREAM_START, payload),

  abortChatStream: (requestId: string): void => {
    ipcRenderer.send(IpcChannels.CHAT_STREAM_ABORT, requestId)
  },

  completeChat: (payload: {
    baseURL: string
    apiKey: string
    model: string
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
    temperature?: number
  }): Promise<IpcResult<{ content: string }>> =>
    ipcRenderer.invoke(IpcChannels.CHAT_COMPLETE, payload),

  onMousePassthroughChanged: (listener: (payload: PassthroughPayload) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: PassthroughPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.MOUSE_PASSTHROUGH_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.MOUSE_PASSTHROUGH_CHANGED, handler)
    }
  },

  onSettingsChanged: (listener: (payload: SettingsPayload) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: SettingsPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.SETTINGS_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.SETTINGS_CHANGED, handler)
    }
  },

  onProfileChanged: (listener: (payload: UserProfilePayload) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: UserProfilePayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.PROFILE_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.PROFILE_CHANGED, handler)
    }
  },

  onPetDockChanged: (listener: (payload: DockPayload) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: DockPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.PET_DOCK_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.PET_DOCK_CHANGED, handler)
    }
  },

  onTrayCommand: (listener: (payload: TrayCommandPayload) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: TrayCommandPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.TRAY_COMMAND, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.TRAY_COMMAND, handler)
    }
  },

  onChatStreamChunk: (
    listener: (payload: { requestId: string; chunk: string }) => void
  ): (() => void) => {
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

  onChatStreamEnd: (listener: (payload: { requestId: string }) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: { requestId: string }): void => {
      listener(payload)
    }
    ipcRenderer.on(IpcChannels.CHAT_STREAM_END, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.CHAT_STREAM_END, handler)
    }
  },

  onChatStreamError: (
    listener: (payload: { requestId: string; error: string }) => void
  ): (() => void) => {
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
