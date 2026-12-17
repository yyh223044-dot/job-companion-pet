import type { AiChatConfig } from '../../stores/chat'
import type { UserProfileState } from '../../stores/userProfile'
import { getWindowApi } from '../../ipc/window-api'

export type ResumeProfileDraft = Pick<
  UserProfileState,
  'targetRole' | 'techStack' | 'years' | 'advantages'
>

const RESUME_SYSTEM_PROMPT = `你是一个专业的 HR。请从以下简历文本中提取求职者的目标岗位、核心技能/技术栈、工作年限、个人优势。
岗位不限技术岗，需兼容产品、运营、设计、市场等职能。
请严格以 JSON 格式返回：{"targetRole":"","techStack":"","years":null,"advantages":""}。
约束：
1. 只输出 JSON 对象，不要 Markdown 代码块，不要任何其它说明文字。
2. techStack 字段写入「核心技术栈或核心专业技能」，用逗号分隔的字符串；例如编程语言/框架，或设计工具（Figma/Axure）、产品方法论、运营数据指标、投放渠道等，按简历实际岗位提取。
3. years 为数字（年），推不出时用 null。
4. 薪资、不接受项不要臆造；advantages 可概括项目亮点与业务成果，推不出则空字符串。`

/** 去掉模型偶发包裹的 ```json ... ``` */
export function stripJsonFence(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fenced?.[1]) return fenced[1].trim()
  return trimmed
}

/** 从混杂文本中截取第一个 JSON 对象。 */
export function extractJsonObject(raw: string): string {
  const cleaned = stripJsonFence(raw)
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start >= 0 && end > start) return cleaned.slice(start, end + 1)
  return cleaned
}

/** 把模型返回的年限规范为数字或 null。 */
function normalizeYears(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value * 10) / 10
  }
  if (typeof value === 'string') {
    const matched = value.match(/(\d+(?:\.\d+)?)/)
    if (!matched) return null
    const num = Number(matched[1])
    if (!Number.isFinite(num) || num < 0) return null
    return Math.round(num * 10) / 10
  }
  return null
}

/** 解析模型 JSON 为可编辑画像草案。 */
export function parseResumeProfileJson(raw: string): ResumeProfileDraft {
  const jsonText = extractJsonObject(raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    throw new Error('模型返回不是合法 JSON，请重试或改用手填')
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('模型返回结构无效')
  }

  const obj = parsed as Record<string, unknown>
  return {
    targetRole: typeof obj.targetRole === 'string' ? obj.targetRole.trim() : '',
    techStack: typeof obj.techStack === 'string' ? obj.techStack.trim() : '',
    years: normalizeYears(obj.years),
    advantages: typeof obj.advantages === 'string' ? obj.advantages.trim() : ''
  }
}

/**
 * 调用现有主进程非流式 completeChat，将简历文本抽取为可编辑画像草案。
 */
export async function parseResumeToProfile(
  text: string,
  config: AiChatConfig
): Promise<ResumeProfileDraft> {
  const resume = text.trim()
  if (!resume) throw new Error('简历文本为空')
  if (!config.baseURL.trim() || !config.apiKey.trim() || !config.model.trim()) {
    throw new Error('请先在设置中配置 baseURL / apiKey / model')
  }

  // 控制上下文长度，避免超长简历打爆上下文
  const clipped = resume.length > 12000 ? `${resume.slice(0, 12000)}\n…(已截断)` : resume

  const api = getWindowApi()
  if (!api) {
    throw new Error('桌宠 IPC 不可用，请使用 Electron 窗口（pnpm dev）而不是浏览器预览')
  }
  if (typeof api.completeChat !== 'function') {
    // preload 变更后需整进程重启；仅刷新渲染进程不会更新 contextBridge
    throw new Error('简历解析通道未加载，请完全退出后重新运行 pnpm dev')
  }

  const result = await api.completeChat({
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    model: config.model,
    temperature: 0.2,
    messages: [
      { role: 'system', content: RESUME_SYSTEM_PROMPT },
      { role: 'user', content: `简历文本如下：\n\n${clipped}` }
    ]
  })

  if (!result.ok) throw new Error(result.error)
  return parseResumeProfileJson(result.data.content)
}
