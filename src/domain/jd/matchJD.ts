import type { AiChatConfig } from '../../stores/chat'
import type { UserProfileState } from '../../stores/userProfile'
import { getWindowApi } from '../../ipc/window-api'
import { extractJsonObject } from '../profile/parseResume'

/** 匹配结论三档，便于后续驱动宠物情绪。 */
export type JdMatchVerdict = 'worth' | 'maybe' | 'skip'

export type JdMatchResult = {
  /** 0～100 */
  matchScore: number
  verdict: JdMatchVerdict
  /** 公司名；解析后保证非空（至少为「未知公司」） */
  company: string
  /** 岗位名；解析后保证非空（至少为「未知岗位」或 JD 摘要） */
  jobTitle: string
  matchPoints: string[]
  missingSkills: string[]
  interviewTips: string[]
  /** 一句话建议 */
  advice: string
}

export type JdMatchProfileInput = Pick<
  UserProfileState,
  'targetRole' | 'techStack' | 'years' | 'advantages'
>

/** 高匹配：分数 ≥75 且结论为 worth，用于切 happy。 */
export function isHighMatch(result: Pick<JdMatchResult, 'matchScore' | 'verdict'>): boolean {
  return result.matchScore >= 75 && result.verdict === 'worth'
}

/** JD 文本截断摘要，写入投递记录方便回看。 */
export function summarizeJdText(jdText: string, maxLen = 200): string {
  const trimmed = jdText.trim().replace(/\s+/g, ' ')
  if (trimmed.length <= maxLen) return trimmed
  return `${trimmed.slice(0, maxLen)}…`
}

/** 是否视为无效公司/岗位标签（空、未识别、占位词）。 */
export function isBlankJobLabel(value: string, kind: 'company' | 'job'): boolean {
  const text = value.trim()
  if (!text) return true
  if (/^(n\/a|null|undefined|无|暂无)$/i.test(text)) return true
  if (/^未识别/.test(text)) return true
  if (kind === 'company') {
    return /^(未知公司|公司未知|公司名称?未知)$/i.test(text)
  }
  return /^(未知岗位|未知职位|岗位未知|职位未知)$/i.test(text)
}

/** 用 JD 开头若干字生成岗位兜底名。 */
export function fallbackJobTitleFromJd(jdText: string, maxLen = 10): string {
  const compact = jdText.trim().replace(/\s+/g, ' ')
  if (!compact) return '未知岗位'
  if (compact.length <= maxLen) return compact
  return `${compact.slice(0, maxLen)}…`
}

/**
 * 写入投递前的公司/岗位兜底：禁止空串与「未识别*」。
 * 公司兜底为「未知公司」；岗位优先 JD 前 10 字摘要。
 */
export function resolveRecordLabels(
  company: string,
  jobTitle: string,
  jdText: string
): { company: string; jobTitle: string } {
  let nextCompany = company.trim()
  let nextTitle = jobTitle.trim()

  if (isBlankJobLabel(nextCompany, 'company')) {
    nextCompany = '未知公司'
  }
  if (isBlankJobLabel(nextTitle, 'job')) {
    nextTitle = fallbackJobTitleFromJd(jdText)
  }
  if (!nextCompany) nextCompany = '未知公司'
  if (!nextTitle) nextTitle = '未知岗位'
  return { company: nextCompany, jobTitle: nextTitle }
}

const JD_MATCH_SYSTEM_PROMPT = `你是求职匹配顾问，服务研发、产品、运营、设计等岗位。
根据【候选人画像】与【职位 JD】做结构化匹配分析。
只输出一个 JSON 对象，不要 Markdown 代码块，不要其它说明文字。
JSON 字段与约束：
{
  "matchScore": 0到100的整数,
  "verdict": "worth" | "maybe" | "skip",
  "company": "非空字符串：公司名；无明确抬头时根据上下文合理推断简短名称，仍无法推断则填「未知公司」，禁止空字符串",
  "jobTitle": "非空字符串：岗位名；无明确抬头时根据职责/标题推断（如「全栈开发」「前端工程师」），仍无法推断则填「未知岗位」，禁止空字符串",
  "matchPoints": ["核心匹配点，2～4条"],
  "missingSkills": ["相对 JD 的缺失或弱项，1～4条；无明显缺失可空数组"],
  "interviewTips": ["面试准备建议，2～3条"],
  "advice": "一句话行动建议（投/改简历再投/跳过等）"
}
判定参考：matchScore≥75 且硬性条件大致匹配 → worth；45～74 → maybe；否则 skip。
禁止编造画像中没有的硬性事实。
company 与 jobTitle 必须为非空字符串，绝不要返回 "" 或仅空白。`

/** 将匹配分钳到 0～100 的整数。 */
function clampScore(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return 0
  return Math.min(100, Math.max(0, Math.round(num)))
}

/** 把未知值规范为字符串数组并截断长度。 */
function asStringArray(value: unknown, max = 6): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, max)
}

/** 规范 verdict；非法时按分数推断三档。 */
function normalizeVerdict(value: unknown, score: number): JdMatchVerdict {
  if (value === 'worth' || value === 'maybe' || value === 'skip') return value
  if (score >= 75) return 'worth'
  if (score >= 45) return 'maybe'
  return 'skip'
}

/**
 * 解析模型返回为结构化匹配结果。
 * @param jdText 可选：用于岗位名兜底（JD 前 10 字）
 */
export function parseJdMatchJson(raw: string, jdText = ''): JdMatchResult {
  const jsonText = extractJsonObject(raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    throw new Error('模型返回不是合法 JSON，请重试')
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('模型返回结构无效')
  }

  const obj = parsed as Record<string, unknown>
  const matchScore = clampScore(obj.matchScore)
  const labels = resolveRecordLabels(
    typeof obj.company === 'string' ? obj.company : '',
    typeof obj.jobTitle === 'string' ? obj.jobTitle : '',
    jdText
  )
  return {
    matchScore,
    verdict: normalizeVerdict(obj.verdict, matchScore),
    company: labels.company,
    jobTitle: labels.jobTitle,
    matchPoints: asStringArray(obj.matchPoints, 4),
    missingSkills: asStringArray(obj.missingSkills, 4),
    interviewTips: asStringArray(obj.interviewTips, 3),
    advice: typeof obj.advice === 'string' ? obj.advice.trim() : ''
  }
}

/** 拼装画像 + JD 的用户侧提示词正文。 */
function buildUserPayload(profile: JdMatchProfileInput, jdText: string): string {
  const yearsText =
    profile.years === null || profile.years === undefined ? '待补充' : String(profile.years)
  return [
    '【候选人画像】',
    `目标岗位：${profile.targetRole || '待补充'}`,
    `核心技能/技术栈：${profile.techStack || '待补充'}`,
    `工作年限：${yearsText}`,
    `个人优势/项目亮点：${profile.advantages || '待补充'}`,
    '',
    '【职位 JD】',
    jdText
  ].join('\n')
}

/**
 * 非流式调用主进程 completeChat，对照画像与 JD 返回结构化匹配结果。
 */
export async function matchJdWithProfile(
  jdText: string,
  profile: JdMatchProfileInput,
  config: AiChatConfig
): Promise<JdMatchResult> {
  const jd = jdText.trim()
  if (!jd) throw new Error('请先粘贴 JD 文本')
  if (!config.baseURL.trim() || !config.apiKey.trim() || !config.model.trim()) {
    throw new Error('请先在设置中配置 baseURL / apiKey / model')
  }

  const clipped = jd.length > 10000 ? `${jd.slice(0, 10000)}\n…(已截断)` : jd

  const api = getWindowApi()
  if (!api) {
    throw new Error('桌宠 IPC 不可用，请使用 Electron 窗口（pnpm dev）而不是浏览器预览')
  }
  if (typeof api.completeChat !== 'function') {
    throw new Error('AI 补全通道未加载，请完全退出后重新运行 pnpm dev')
  }

  const result = await api.completeChat({
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    model: config.model,
    temperature: 0.2,
    messages: [
      { role: 'system', content: JD_MATCH_SYSTEM_PROMPT },
      { role: 'user', content: buildUserPayload(profile, clipped) }
    ]
  })

  if (!result.ok) throw new Error(result.error)
  return parseJdMatchJson(result.data.content, clipped)
}
