/** IPC 频道名：主进程与预加载脚本的唯一来源。 */
export const IpcChannels = {
  TOGGLE_MOUSE_PASSTHROUGH: 'pet:toggle-mouse-passthrough',
  SET_POINTER_OVER_PET: 'pet:set-pointer-over-pet',
  MOUSE_PASSTHROUGH_CHANGED: 'pet:mouse-passthrough-changed',
  WINDOW_DRAG_START: 'pet:window-drag-start',
  WINDOW_DRAG_MOVE: 'pet:window-drag-move',
  WINDOW_DRAG_END: 'pet:window-drag-end',
  GET_SETTINGS: 'pet:get-settings',
  UPDATE_SETTINGS: 'pet:update-settings',
  SETTINGS_CHANGED: 'pet:settings-changed',
  GET_PROFILE: 'pet:get-profile',
  UPDATE_PROFILE: 'pet:update-profile',
  PROFILE_CHANGED: 'pet:profile-changed',
  TOGGLE_PET_DOCK: 'pet:toggle-pet-dock',
  PET_DOCK_CHANGED: 'pet:pet-dock-changed',
  /** 渲染进程请求展开/收起对话面板窗口尺寸 */
  SET_CHAT_PANEL_OPEN: 'pet:set-chat-panel-open',
  /** 对话大窗自定义拉伸（透明无边框下原生拉伸不可靠） */
  CHAT_PANEL_RESIZE_START: 'pet:chat-panel-resize-start',
  CHAT_PANEL_RESIZE_MOVE: 'pet:chat-panel-resize-move',
  CHAT_PANEL_RESIZE_END: 'pet:chat-panel-resize-end',
  /** 主进程（托盘等）通知渲染进程切换对话/设置 UI */
  TRAY_COMMAND: 'pet:tray-command',
  /** 主进程代发 OpenAI 兼容流式请求（避开渲染进程 CORS/CSP） */
  CHAT_STREAM_START: 'pet:chat-stream-start',
  CHAT_STREAM_ABORT: 'pet:chat-stream-abort',
  CHAT_STREAM_CHUNK: 'pet:chat-stream-chunk',
  CHAT_STREAM_END: 'pet:chat-stream-end',
  CHAT_STREAM_ERROR: 'pet:chat-stream-error',
  /** 主进程非流式一次性补全（简历解析等） */
  CHAT_COMPLETE: 'pet:chat-complete',
  /** 多轮对话历史读写（整表持久化，禁止按 chunk 写盘） */
  GET_CHAT_HISTORY: 'pet:get-chat-history',
  SAVE_CHAT_HISTORY: 'pet:save-chat-history',
  /** 轻量投递记录：列表读取 + 追加 / 删除 */
  GET_APPLICATIONS: 'pet:get-applications',
  APPEND_APPLICATION: 'pet:append-application',
  DELETE_APPLICATION: 'pet:delete-application'
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]
