import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { buildSystemPrompt } from '../domain/profile/buildSystemPrompt'
import { getWindowApi } from '../ipc/window-api'
import { useUserProfileStore } from './userProfile'

export type ChatRole = 'user' | 'assistant' | 'system'

export type ChatMessage = {
  id: string
  role: ChatRole
  content: string
}

/** OpenAI 兼容协议连接配置（由设置弹窗注入，禁止硬编码密钥）。 */
export type AiChatConfig = {
  baseURL: string
  apiKey: string
  model: string
}

type OpenAiChatChunk = {
  choices?: Array<{
    delta?: { content?: string | null }
    finish_reason?: string | null
  }>
}

/** 生成聊天消息唯一 id。 */
function createMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

/** 读取当前画像；内存为空时强制 hydrate，避免开窗竞态导致 system 未注入。 */
async function resolveSystemPrompt(): Promise<string | null> {
  const profileStore = useUserProfileStore()

  /** 从画像 store 拼装 buildSystemPrompt 所需快照 */
  const readSnapshot = (): Parameters<typeof buildSystemPrompt>[0] => ({
    targetRole: profileStore.targetRole,
    techStack: profileStore.techStack,
    years: profileStore.years,
    advantages: profileStore.advantages,
    updatedAt: profileStore.updatedAt
  })

  let prompt = buildSystemPrompt(readSnapshot())
  if (prompt) return prompt

  await profileStore.hydrate()
  prompt = buildSystemPrompt(readSnapshot())
  return prompt
}

/** 归一化 baseURL，得到 chat/completions 完整地址。 */
export function buildChatCompletionsUrl(baseURL: string): string {
  const trimmed = baseURL.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (trimmed.endsWith('/chat/completions')) return trimmed
  return `${trimmed}/chat/completions`
}

/** 校验 AI 配置完整性，失败返回错误文案。 */
function validateConfig(config: AiChatConfig): string | null {
  if (!config.baseURL.trim()) return '请先在设置中填写 baseURL'
  if (!config.apiKey.trim()) return '请先在设置中填写 apiKey'
  if (!config.model.trim()) return '请先在设置中填写 model'
  if (!buildChatCompletionsUrl(config.baseURL)) return 'baseURL 无效'
  return null
}

/**
 * 从 SSE 缓冲区拆出完整事件；返回剩余未完整的尾部。
 * 兼容 `\n\n` 与 `\r\n\r\n` 分隔。
 */
function splitSseEvents(buffer: string): { events: string[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n\n')
  const rest = parts.pop() ?? ''
  return { events: parts.filter((part) => part.trim().length > 0), rest }
}

/** 解析单个 SSE 事件中的 data 行，汇总为一个 JSON 字符串（跳过 [DONE]）。 */
function extractSseDataPayload(eventText: string): string | null {
  const dataLines: string[] = []
  for (const rawLine of eventText.split('\n')) {
    const line = rawLine.trimEnd()
    if (!line || line.startsWith(':')) continue
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }
  if (dataLines.length === 0) return null
  const payload = dataLines.join('\n')
  if (payload === '[DONE]') return null
  return payload
}

/** 从 SSE data 行解析 delta 文本增量。 */
function readDeltaContent(payload: string): string {
  try {
    const json = JSON.parse(payload) as OpenAiChatChunk
    return json.choices?.[0]?.delta?.content ?? ''
  } catch {
    return ''
  }
}

/** 消费缓冲中的完整 SSE 事件行并累加内容。 */
function consumeSseBuffer(
  buffer: string,
  onDelta: (delta: string) => void,
  flushTail = false
): string {
  const source = flushTail && buffer.trim() ? `${buffer}\n\n` : buffer
  const { events, rest } = splitSseEvents(source)
  for (const eventText of events) {
    const payload = extractSseDataPayload(eventText)
    if (!payload) continue
    const delta = readDeltaContent(payload)
    if (delta) onDelta(delta)
  }
  return flushTail ? '' : rest
}

export const useChatStore = defineStore('chat', () => {
  const messages = ref<ChatMessage[]>([])
  const streaming = ref(false)
  const error = ref<string | null>(null)
  const ready = ref(false)

  let activeRequestId: string | null = null
  let activeAssistantId: string | null = null
  let abortRequested = false
  let unsubscribeChunk: (() => void) | undefined
  let unsubscribeEnd: (() => void) | undefined
  let unsubscribeError: (() => void) | undefined
  let persistInFlight: Promise<void> | null = null

  const hasMessages = computed(() => messages.value.length > 0)
  const lastMessage = computed(() => messages.value[messages.value.length - 1] ?? null)

  /** 解除当前流式 IPC 监听，避免串台。 */
  function clearStreamListeners(): void {
    unsubscribeChunk?.()
    unsubscribeEnd?.()
    unsubscribeError?.()
    unsubscribeChunk = undefined
    unsubscribeEnd = undefined
    unsubscribeError = undefined
  }

  /** 清空对话错误提示。 */
  function clearError(): void {
    error.value = null
  }

  /** 仅在流式结束后整表落盘，禁止按 chunk 写磁盘。 */
  async function persistMessages(): Promise<void> {
    const api = getWindowApi()
    if (!api?.saveChatHistory) return

    const payload = messages.value
      .filter((item) => item.role === 'user' || item.role === 'assistant')
      .map((item) => ({
        id: item.id,
        role: item.role as 'user' | 'assistant',
        content: item.content
      }))

    /** 串行执行一次整表保存，避免并发写盘互相覆盖 */
    const run = async (): Promise<void> => {
      const result = await api.saveChatHistory(payload)
      if (!result.ok) {
        console.error(result.error)
      }
    }

    persistInFlight = (persistInFlight ?? Promise.resolve())
      .then(run, run)
      .finally(() => {
        persistInFlight = null
      })
    await persistInFlight
  }

  /** 启动时从主进程恢复对话历史。 */
  async function hydrate(): Promise<void> {
    const api = getWindowApi()
    if (!api?.getChatHistory) {
      ready.value = true
      return
    }

    const result = await api.getChatHistory()
    if (!result.ok) {
      console.error(result.error)
      ready.value = true
      return
    }

    messages.value = result.data.map((item) => ({
      id: item.id,
      role: item.role,
      content: item.content
    }))
    ready.value = true
  }

  /** 停止流式、清空消息并整表落盘。 */
  function clearMessages(): void {
    stopStreaming()
    messages.value = []
    error.value = null
    activeAssistantId = null
    void persistMessages()
  }

  /** 把流式增量追加到当前助手气泡。 */
  function appendAssistantChunk(chunk: string): void {
    if (!chunk || !activeAssistantId) return
    const target = messages.value.find((item) => item.id === activeAssistantId)
    if (!target || target.role !== 'assistant') return
    target.content += chunk
  }

  /** 写入对话错误文案供 UI 展示。 */
  function setError(message: string): void {
    error.value = message
  }

  /** 中断当前流式请求（再次点击桌宠 / 停止按钮）。 */
  function stopStreaming(): void {
    if (!activeRequestId) return
    abortRequested = true
    getWindowApi()?.abortChatStream?.(activeRequestId)
  }

  /**
   * 浏览器预览回退：直接 fetch（可能受 CORS 限制）。
   * Electron 正式路径走主进程代理。
   */
  async function sendMessageViaRendererFetch(
    historyPayload: Array<{ role: ChatRole; content: string }>,
    config: AiChatConfig,
    assistantMessageId: string,
    signal: AbortSignal
  ): Promise<void> {
    const response = await fetch(buildChatCompletionsUrl(config.baseURL), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`
      },
      body: JSON.stringify({
        model: config.model.trim(),
        stream: true,
        messages: historyPayload
      }),
      signal
    })

    if (!response.ok) {
      let detail = ''
      try {
        detail = (await response.text()).trim()
      } catch {
        detail = ''
      }
      const suffix = detail ? `：${detail.slice(0, 240)}` : ''
      throw new Error(`请求失败 (${response.status})${suffix}`)
    }

    const body = response.body
    if (!body) throw new Error('响应缺少可读流 body')

    const reader = body.getReader()
    const decoder = new TextDecoder('utf-8')
    let sseBuffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      sseBuffer += decoder.decode(value, { stream: true })
      sseBuffer = consumeSseBuffer(sseBuffer, appendAssistantChunk)
    }

    sseBuffer += decoder.decode()
    consumeSseBuffer(sseBuffer, appendAssistantChunk, true)

    const assistant = messages.value.find((item) => item.id === assistantMessageId)
    if (assistant && !assistant.content.trim()) {
      assistant.content = '（模型未返回内容）'
    }
  }

  /** 主进程原生 fetch 拉流，渲染进程解析 SSE（规避 CSP/CORS Failed to fetch）。 */
  async function sendMessageViaMainProxy(
    historyPayload: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
    config: AiChatConfig,
    assistantMessageId: string
  ): Promise<void> {
    const api = getWindowApi()
    if (!api?.startChatStream) {
      throw new Error('对话 IPC 不可用')
    }

    const start = await api.startChatStream({
      baseURL: config.baseURL,
      apiKey: config.apiKey,
      model: config.model,
      messages: historyPayload
    })

    if (!start.ok) {
      throw new Error(start.error)
    }

    const requestId = start.data.requestId
    activeRequestId = requestId
    let sseBuffer = ''

    await new Promise<void>((resolve, reject) => {
      unsubscribeChunk = api.onChatStreamChunk((payload) => {
        if (payload.requestId !== requestId) return
        sseBuffer += payload.chunk
        sseBuffer = consumeSseBuffer(sseBuffer, appendAssistantChunk)
      })

      unsubscribeEnd = api.onChatStreamEnd((payload) => {
        if (payload.requestId !== requestId) return
        consumeSseBuffer(sseBuffer, appendAssistantChunk, true)
        sseBuffer = ''
        resolve()
      })

      unsubscribeError = api.onChatStreamError((payload) => {
        if (payload.requestId !== requestId) return
        reject(new Error(payload.error))
      })
    })

    const assistant = messages.value.find((item) => item.id === assistantMessageId)
    if (assistant && !assistant.content.trim()) {
      assistant.content = abortRequested ? '（已停止生成）' : '（模型未返回内容）'
    }
  }

  /**
   * 发送用户消息并拉取助手流式回复。
   * Electron：主进程 fetch + IPC 推块；预览环境：渲染进程 fetch 回退。
   */
  async function sendMessage(content: string, config: AiChatConfig): Promise<void> {
    const text = content.trim()
    if (!text || streaming.value) return

    const configError = validateConfig(config)
    if (configError) {
      setError(configError)
      return
    }

    clearError()
    clearStreamListeners()
    abortRequested = false

    const userMessage: ChatMessage = {
      id: createMessageId(),
      role: 'user',
      content: text
    }
    const assistantMessage: ChatMessage = {
      id: createMessageId(),
      role: 'assistant',
      content: ''
    }

    messages.value.push(userMessage, assistantMessage)
    activeAssistantId = assistantMessage.id
    streaming.value = true

    /** 仅发给模型的上下文：不把 system 写入界面历史列表 */
    const historyPayload: Array<{ role: ChatRole; content: string }> = messages.value
      .filter((item) => item.id !== assistantMessage.id)
      .filter((item) => item.role === 'user' || item.role === 'assistant')
      .map((item) => ({ role: item.role, content: item.content }))

    const systemPrompt = await resolveSystemPrompt()
    /** 部分模型对 system 遵从较弱：请求侧强化本轮用户句，界面仍显示原文 */
    const requestHistory = systemPrompt
      ? historyPayload.map((item, index) => {
          const isLastUser =
            index === historyPayload.length - 1 && item.role === 'user' && item.content === text
          if (!isLastUser) return item
          return {
            role: item.role,
            content: `【指令】请严格依据系统消息中的【候选人画像】作答，禁止再向我索要岗位、技术栈、工作年限或个人优势。\n\n${item.content}`
          }
        })
      : historyPayload

    const requestMessages: Array<{ role: ChatRole; content: string }> = systemPrompt
      ? [{ role: 'system', content: systemPrompt }, ...requestHistory]
      : requestHistory

    const api = getWindowApi()
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null

    try {
      if (api?.startChatStream) {
        await sendMessageViaMainProxy(requestMessages, config, assistantMessage.id)
      } else if (controller) {
        activeRequestId = 'renderer-fetch'
        await sendMessageViaRendererFetch(
          requestMessages,
          config,
          assistantMessage.id,
          controller.signal
        )
      } else {
        throw new Error('当前环境无法发起流式请求')
      }
    } catch (err) {
      if (abortRequested || (err instanceof DOMException && err.name === 'AbortError')) {
        const assistant = messages.value.find((item) => item.id === assistantMessage.id)
        if (assistant && !assistant.content.trim()) {
          assistant.content = '（已停止生成）'
        }
      } else {
        const message = err instanceof Error ? err.message : '流式请求失败'
        setError(message)
        const assistant = messages.value.find((item) => item.id === assistantMessage.id)
        if (assistant && !assistant.content.trim()) {
          assistant.content = `（出错：${message}）`
        }
      }
    } finally {
      clearStreamListeners()
      activeRequestId = null
      streaming.value = false
      activeAssistantId = null
      abortRequested = false
      // 流式完全结束后再统一持久化（含中断/出错后的最终 messages）
      void persistMessages()
    }
  }

  return {
    messages,
    streaming,
    error,
    ready,
    hasMessages,
    lastMessage,
    hydrate,
    clearError,
    clearMessages,
    appendAssistantChunk,
    setError,
    stopStreaming,
    sendMessage
  }
})
