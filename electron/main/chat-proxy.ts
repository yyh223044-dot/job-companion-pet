import { randomUUID } from 'crypto'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { IpcChannels } from '../channels'

export type ChatStreamStartPayload = {
  baseURL: string
  apiKey: string
  model: string
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
}

type ActiveStream = {
  controller: AbortController
  sender: WebContents
}

const activeStreams = new Map<string, ActiveStream>()

/** 把 baseURL 规范为 chat/completions 完整地址。 */
function buildChatCompletionsUrl(baseURL: string): string {
  const trimmed = baseURL.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (trimmed.endsWith('/chat/completions')) return trimmed
  return `${trimmed}/chat/completions`
}

/** 向渲染进程推送一段 SSE 原始文本块。 */
function sendChunk(sender: WebContents, requestId: string, chunk: string): void {
  if (sender.isDestroyed()) return
  sender.send(IpcChannels.CHAT_STREAM_CHUNK, { requestId, chunk })
}

/** 通知渲染进程该次流式请求已正常结束。 */
function sendEnd(sender: WebContents, requestId: string): void {
  if (sender.isDestroyed()) return
  sender.send(IpcChannels.CHAT_STREAM_END, { requestId })
}

/** 通知渲染进程该次流式请求失败及原因。 */
function sendError(sender: WebContents, requestId: string, error: string): void {
  if (sender.isDestroyed()) return
  sender.send(IpcChannels.CHAT_STREAM_ERROR, { requestId, error })
}

/** 按 requestId 中止进行中的流式请求。 */
export function abortChatStream(requestId: unknown): { ok: true } | { ok: false; error: string } {
  if (typeof requestId !== 'string' || !requestId) {
    return { ok: false, error: 'requestId 无效' }
  }
  const active = activeStreams.get(requestId)
  if (!active) return { ok: true }
  active.controller.abort()
  activeStreams.delete(requestId)
  return { ok: true }
}

/** 中止全部进行中的流式请求（退出前清理）。 */
export function abortAllChatStreams(): void {
  for (const [id, active] of activeStreams) {
    active.controller.abort()
    activeStreams.delete(id)
  }
}

/**
 * 在主进程用原生 fetch 拉取 SSE，再把原始文本块推给渲染进程解析。
 * 避免渲染进程直连第三方 API 时的 CSP / CORS「Failed to fetch」。
 */
export async function startChatStream(
  event: IpcMainInvokeEvent,
  payload: unknown
): Promise<{ ok: true; data: { requestId: string } } | { ok: false; error: string }> {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: '流式请求参数无效' }
  }

  const body = payload as Partial<ChatStreamStartPayload>
  const baseURL = typeof body.baseURL === 'string' ? body.baseURL : ''
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey : ''
  const model = typeof body.model === 'string' ? body.model : ''
  const messages = Array.isArray(body.messages) ? body.messages : null

  if (!baseURL.trim() || !apiKey.trim() || !model.trim() || !messages) {
    return { ok: false, error: '请完整配置 baseURL / apiKey / model' }
  }

  const url = buildChatCompletionsUrl(baseURL)
  if (!url) return { ok: false, error: 'baseURL 无效' }

  const requestId = randomUUID()
  const controller = new AbortController()
  const sender = event.sender
  activeStreams.set(requestId, { controller, sender })

  void (async () => {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`
        },
        body: JSON.stringify({
          model: model.trim(),
          stream: true,
          messages
        }),
        signal: controller.signal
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

      const stream = response.body
      if (!stream) {
        throw new Error('响应缺少可读流 body')
      }

      const reader = stream.getReader()
      const decoder = new TextDecoder('utf-8')

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        if (chunk) sendChunk(sender, requestId, chunk)
      }

      const tail = decoder.decode()
      if (tail) sendChunk(sender, requestId, tail)
      sendEnd(sender, requestId)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        sendEnd(sender, requestId)
      } else {
        const message = error instanceof Error ? error.message : '流式请求失败'
        sendError(sender, requestId, message)
      }
    } finally {
      activeStreams.delete(requestId)
    }
  })()

  return { ok: true, data: { requestId } }
}

export type ChatCompletePayload = {
  baseURL: string
  apiKey: string
  model: string
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
  /** 采样温度，简历抽取建议偏低 */
  temperature?: number
}

type OpenAiChatCompletionResponse = {
  choices?: Array<{
    message?: { content?: string | null }
  }>
}

/**
 * 主进程非流式一次性补全，供简历画像抽取等场景使用。
 */
export async function completeChatOnce(
  payload: unknown
): Promise<{ ok: true; data: { content: string } } | { ok: false; error: string }> {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: '补全请求参数无效' }
  }

  const body = payload as Partial<ChatCompletePayload>
  const baseURL = typeof body.baseURL === 'string' ? body.baseURL : ''
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey : ''
  const model = typeof body.model === 'string' ? body.model : ''
  const messages = Array.isArray(body.messages) ? body.messages : null
  const temperature = typeof body.temperature === 'number' ? body.temperature : 0.2

  if (!baseURL.trim() || !apiKey.trim() || !model.trim() || !messages) {
    return { ok: false, error: '请完整配置 baseURL / apiKey / model' }
  }

  const url = buildChatCompletionsUrl(baseURL)
  if (!url) return { ok: false, error: 'baseURL 无效' }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`
      },
      body: JSON.stringify({
        model: model.trim(),
        stream: false,
        temperature,
        messages
      })
    })

    if (!response.ok) {
      let detail = ''
      try {
        detail = (await response.text()).trim()
      } catch {
        detail = ''
      }
      const suffix = detail ? `：${detail.slice(0, 240)}` : ''
      return { ok: false, error: `请求失败 (${response.status})${suffix}` }
    }

    const json = (await response.json()) as OpenAiChatCompletionResponse
    const content = json.choices?.[0]?.message?.content?.trim() ?? ''
    if (!content) return { ok: false, error: '模型未返回内容' }
    return { ok: true, data: { content } }
  } catch (error) {
    const message = error instanceof Error ? error.message : '补全请求失败'
    return { ok: false, error: message }
  }
}
