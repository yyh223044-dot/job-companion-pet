/** 预加载白名单接口形状；不依赖 Window 全局增强，避免 Vetur 误报。 */

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

export type PassthroughPayload = { passthrough: boolean }

export type DockPayload = {
  docked: boolean
  edge: 'left' | 'right' | 'top' | 'bottom' | null
}

export type SettingsPayload = {
  alwaysOnTop: boolean
  opacity: number
  remindersEnabled: boolean
  noReplyDays: number
  aiBaseURL: string
  aiApiKey: string
  aiModel: string
}

export type UserProfilePayload = {
  targetRole: string
  techStack: string
  years: number | null
  advantages: string
  updatedAt: string
}

export type ChatPanelPayload = {
  open: boolean
}

export type TrayCommandPayload = {
  action: 'open-chat' | 'open-settings' | 'close-panels'
}

export type ChatStreamStartRequest = {
  baseURL: string
  apiKey: string
  model: string
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
}

export type ChatStreamStartPayload = {
  requestId: string
}

export type ChatStreamChunkPayload = {
  requestId: string
  chunk: string
}

export type ChatStreamEndPayload = {
  requestId: string
}

export type ChatStreamErrorPayload = {
  requestId: string
  error: string
}

export type ChatCompleteRequest = {
  baseURL: string
  apiKey: string
  model: string
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
  temperature?: number
}

export type ChatCompletePayload = {
  content: string
}

export type ChatHistoryMessagePayload = {
  id: string
  role: 'user' | 'assistant'
  content: string
}

export type ApplicationPayload = {
  id: string
  company: string
  jobTitle: string
  appliedAt: string
  matchScore: number
  jdSummary: string
}

export type AppendApplicationRequest = {
  company: string
  jobTitle: string
  matchScore: number
  jdSummary: string
  appliedAt?: string
}

export interface PetApi {
  toggleMousePassthrough: () => Promise<IpcResult<PassthroughPayload>>
  setPointerOverPet: (over: boolean) => void
  startWindowDrag: () => Promise<IpcResult<{ dragging: boolean }>>
  moveWindowDrag: () => void
  endWindowDrag: () => Promise<IpcResult<{ dragging: boolean; docked: boolean }>>
  getSettings: () => Promise<IpcResult<SettingsPayload>>
  updateSettings: (patch: Partial<SettingsPayload>) => Promise<IpcResult<SettingsPayload>>
  getProfile: () => Promise<IpcResult<UserProfilePayload>>
  updateProfile: (patch: Partial<UserProfilePayload>) => Promise<IpcResult<UserProfilePayload>>
  getChatHistory: () => Promise<IpcResult<ChatHistoryMessagePayload[]>>
  saveChatHistory: (
    messages: ChatHistoryMessagePayload[]
  ) => Promise<IpcResult<ChatHistoryMessagePayload[]>>
  getApplications: () => Promise<IpcResult<ApplicationPayload[]>>
  appendApplication: (
    payload: AppendApplicationRequest
  ) => Promise<IpcResult<ApplicationPayload>>
  deleteApplication: (id: string) => Promise<IpcResult<{ id: string; count: number }>>
  togglePetDock: () => Promise<IpcResult<DockPayload>>
  setChatPanelOpen: (open: boolean) => Promise<IpcResult<ChatPanelPayload>>
  startChatPanelResize: () => Promise<IpcResult<{ resizing: boolean }>>
  moveChatPanelResize: () => void
  endChatPanelResize: () => Promise<
    IpcResult<{ resizing: boolean; width: number; height: number }>
  >
  startChatStream: (
    payload: ChatStreamStartRequest
  ) => Promise<IpcResult<ChatStreamStartPayload>>
  abortChatStream: (requestId: string) => void
  completeChat: (payload: ChatCompleteRequest) => Promise<IpcResult<ChatCompletePayload>>
  onMousePassthroughChanged: (listener: (payload: PassthroughPayload) => void) => () => void
  onSettingsChanged: (listener: (payload: SettingsPayload) => void) => () => void
  onProfileChanged: (listener: (payload: UserProfilePayload) => void) => () => void
  onPetDockChanged: (listener: (payload: DockPayload) => void) => () => void
  onTrayCommand: (listener: (payload: TrayCommandPayload) => void) => () => void
  onChatStreamChunk: (listener: (payload: ChatStreamChunkPayload) => void) => () => void
  onChatStreamEnd: (listener: (payload: ChatStreamEndPayload) => void) => () => void
  onChatStreamError: (listener: (payload: ChatStreamErrorPayload) => void) => () => void
}
