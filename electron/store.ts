import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

/** 本地持久化：settings / 画像 / 对话历史 / 投递记录，路径见 dataDir()。 */
export type AppSettings = {
  alwaysOnTop: boolean
  /** 窗口不透明度 0.4～1 */
  opacity: number
  remindersEnabled: boolean
  /** 无回复天数阈值（设置项预留，当前 UI 未暴露） */
  noReplyDays: number
  /** OpenAI 兼容接口根地址，通常含 /v1 */
  aiBaseURL: string
  /** API Key，仅写入 userData，禁止硬编码进仓库或安装包 */
  aiApiKey: string
  /** 模型名，例如 gpt-4o-mini / deepseek-chat */
  aiModel: string
}

/** 求职画像：供对话 System Prompt 与 JD 匹配使用。 */
export type UserProfile = {
  /** 目标岗位，如：高级前端开发 */
  targetRole: string
  /** 核心技术栈，逗号分隔或自由文本，如：Vue3, Electron, TypeScript */
  techStack: string
  /** 工作年限；未填为 null */
  years: number | null
  /** 个人优势 / 项目亮点 */
  advantages: string
  /** 最近保存时间 ISO */
  updatedAt: string
}

/** 持久化聊天消息（不含 system；流式结束后整表写入）。 */
export type ChatHistoryMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
}

/** 轻量投递记录（M3：从 JD 匹配一键记入，暂无看板）。 */
export type ApplicationRecord = {
  id: string
  company: string
  jobTitle: string
  /** ISO 时间戳 */
  appliedAt: string
  matchScore: number
  /** JD 原文截断摘要（约 200 字） */
  jdSummary: string
}

export type AppDataFile = {
  version: 1
  settings: AppSettings
  profile: UserProfile
  /** 多轮对话历史，重启后恢复 */
  chatHistory: ChatHistoryMessage[]
  applications: ApplicationRecord[]
}

/** 防止历史无限膨胀；超出时保留尾部。 */
const CHAT_HISTORY_MAX_MESSAGES = 200
const APPLICATIONS_MAX = 500

const DEFAULT_SETTINGS: AppSettings = {
  alwaysOnTop: true,
  opacity: 1,
  remindersEnabled: false,
  noReplyDays: 7,
  aiBaseURL: 'https://api.openai.com/v1',
  aiApiKey: '',
  aiModel: 'gpt-4o-mini'
}

export const DEFAULT_PROFILE: UserProfile = {
  targetRole: '',
  techStack: '',
  years: null,
  advantages: '',
  updatedAt: ''
}

const DEFAULT_DATA: AppDataFile = {
  version: 1,
  settings: { ...DEFAULT_SETTINGS },
  profile: { ...DEFAULT_PROFILE },
  chatHistory: [],
  applications: []
}

let cache: AppDataFile | null = null

/** 用户数据目录：`%APPDATA%/<name>/data`（name 来自 package.json，勿改以免丢数据）。 */
function dataDir(): string {
  return join(app.getPath('userData'), 'data')
}

/** 本地 JSON 文件完整路径：`dataDir()/app-data.json`。 */
function dataPath(): string {
  return join(dataDir(), 'app-data.json')
}

/** 将透明度钳到 0.4～1；非法值回退默认。 */
function clampOpacity(value: number): number {
  if (Number.isNaN(value)) return DEFAULT_SETTINGS.opacity
  return Math.min(1, Math.max(0.4, value))
}

/** 把任意输入规范为非负年限（一位小数）或 null。 */
function normalizeYears(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num) || num < 0) return null
  return Math.round(num * 10) / 10
}

/** 清洗并补全求职画像字段。 */
function normalizeProfile(raw: Partial<UserProfile> | null | undefined): UserProfile {
  return {
    targetRole: typeof raw?.targetRole === 'string' ? raw.targetRole.trim() : DEFAULT_PROFILE.targetRole,
    techStack: typeof raw?.techStack === 'string' ? raw.techStack.trim() : DEFAULT_PROFILE.techStack,
    years: normalizeYears(raw?.years),
    advantages: typeof raw?.advantages === 'string' ? raw.advantages.trim() : DEFAULT_PROFILE.advantages,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : DEFAULT_PROFILE.updatedAt
  }
}

/** 校验对话历史结构并截断到上限。 */
function normalizeChatHistory(raw: unknown): ChatHistoryMessage[] {
  if (!Array.isArray(raw)) return []
  const messages: ChatHistoryMessage[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<ChatHistoryMessage>
    const role = row.role
    if (role !== 'user' && role !== 'assistant') continue
    const id = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : ''
    const content = typeof row.content === 'string' ? row.content : ''
    if (!id) continue
    messages.push({ id, role, content })
  }
  if (messages.length <= CHAT_HISTORY_MAX_MESSAGES) return messages
  return messages.slice(-CHAT_HISTORY_MAX_MESSAGES)
}

/** 将匹配分钳到 0～100 的整数。 */
function clampMatchScore(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return 0
  return Math.min(100, Math.max(0, Math.round(num)))
}

/** 校验投递记录列表并截断到上限。 */
function normalizeApplications(raw: unknown): ApplicationRecord[] {
  if (!Array.isArray(raw)) return []
  const list: ApplicationRecord[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<ApplicationRecord>
    const id = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : ''
    if (!id) continue
    list.push({
      id,
      company: typeof row.company === 'string' ? row.company.trim() : '',
      jobTitle: typeof row.jobTitle === 'string' ? row.jobTitle.trim() : '',
      appliedAt:
        typeof row.appliedAt === 'string' && row.appliedAt.trim()
          ? row.appliedAt.trim()
          : new Date().toISOString(),
      matchScore: clampMatchScore(row.matchScore),
      jdSummary: typeof row.jdSummary === 'string' ? row.jdSummary.trim().slice(0, 240) : ''
    })
  }
  if (list.length <= APPLICATIONS_MAX) return list
  return list.slice(-APPLICATIONS_MAX)
}

/** 生成投递记录唯一 id。 */
function createApplicationId(): string {
  return `app_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

/** 把磁盘原始 JSON 规范为完整 AppDataFile。 */
function normalize(raw: Partial<AppDataFile> | null | undefined): AppDataFile {
  const settingsRaw: Partial<AppSettings> = raw?.settings ?? {}
  const profileRaw =
    raw?.profile && typeof raw.profile === 'object' ? (raw.profile as Partial<UserProfile>) : null

  return {
    version: 1,
    settings: {
      alwaysOnTop:
        typeof settingsRaw.alwaysOnTop === 'boolean'
          ? settingsRaw.alwaysOnTop
          : DEFAULT_SETTINGS.alwaysOnTop,
      opacity: clampOpacity(
        typeof settingsRaw.opacity === 'number' ? settingsRaw.opacity : DEFAULT_SETTINGS.opacity
      ),
      remindersEnabled:
        typeof settingsRaw.remindersEnabled === 'boolean'
          ? settingsRaw.remindersEnabled
          : DEFAULT_SETTINGS.remindersEnabled,
      noReplyDays:
        typeof settingsRaw.noReplyDays === 'number' && settingsRaw.noReplyDays > 0
          ? Math.floor(settingsRaw.noReplyDays)
          : DEFAULT_SETTINGS.noReplyDays,
      aiBaseURL:
        typeof settingsRaw.aiBaseURL === 'string' && settingsRaw.aiBaseURL.trim()
          ? settingsRaw.aiBaseURL.trim()
          : DEFAULT_SETTINGS.aiBaseURL,
      aiApiKey: typeof settingsRaw.aiApiKey === 'string' ? settingsRaw.aiApiKey : DEFAULT_SETTINGS.aiApiKey,
      aiModel:
        typeof settingsRaw.aiModel === 'string' && settingsRaw.aiModel.trim()
          ? settingsRaw.aiModel.trim()
          : DEFAULT_SETTINGS.aiModel
    },
    profile: normalizeProfile(profileRaw),
    chatHistory: normalizeChatHistory(
      (raw as Partial<AppDataFile> | null | undefined)?.chatHistory
    ),
    applications: normalizeApplications(raw?.applications)
  }
}

/** 读取并缓存应用数据；失败时回退默认值。 */
export function loadAppData(): AppDataFile {
  if (cache) return cache
  try {
    const path = dataPath()
    if (!existsSync(path)) {
      cache = structuredClone(DEFAULT_DATA)
      return cache
    }
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<AppDataFile>
    cache = normalize(parsed)
    return cache
  } catch {
    cache = structuredClone(DEFAULT_DATA)
    return cache
  }
}

/** 规范化后写入磁盘并更新内存缓存。 */
export function saveAppData(next: AppDataFile): void {
  const normalized = normalize(next)
  cache = normalized
  const dir = dataDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(dataPath(), JSON.stringify(normalized, null, 2), 'utf8')
}

/** 返回当前设置的浅拷贝。 */
export function getSettings(): AppSettings {
  return { ...loadAppData().settings }
}

/** 合并设置补丁、落盘并返回最新设置。 */
export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const data = loadAppData()
  data.settings = normalize({
    ...data,
    settings: { ...data.settings, ...patch }
  }).settings
  saveAppData(data)
  return { ...data.settings }
}

/** 返回当前求职画像的浅拷贝。 */
export function getProfile(): UserProfile {
  return { ...loadAppData().profile }
}

/** 合并画像补丁、刷新 updatedAt 并落盘。 */
export function updateProfile(patch: Partial<UserProfile>): UserProfile {
  const data = loadAppData()
  const merged = normalizeProfile({
    ...data.profile,
    ...patch,
    updatedAt: new Date().toISOString()
  })
  data.profile = merged
  saveAppData(data)
  return { ...merged }
}

/** 返回对话历史副本。 */
export function getChatHistory(): ChatHistoryMessage[] {
  return loadAppData().chatHistory.map((item) => ({ ...item }))
}

/** 整表覆盖保存对话历史并返回副本。 */
export function saveChatHistory(messages: ChatHistoryMessage[]): ChatHistoryMessage[] {
  const data = loadAppData()
  data.chatHistory = normalizeChatHistory(messages)
  saveAppData(data)
  return data.chatHistory.map((item) => ({ ...item }))
}

/** 返回投递记录副本列表。 */
export function getApplications(): ApplicationRecord[] {
  return loadAppData().applications.map((item) => ({ ...item }))
}

/** 返回已投递条数。 */
export function getApplicationCount(): number {
  return loadAppData().applications.length
}

export type AppendApplicationInput = {
  company: string
  jobTitle: string
  matchScore: number
  jdSummary: string
  appliedAt?: string
}

/** 追加一条投递记录并落盘，返回新建记录。 */
export function appendApplication(input: AppendApplicationInput): ApplicationRecord {
  const data = loadAppData()
  const record: ApplicationRecord = {
    id: createApplicationId(),
    company: typeof input.company === 'string' ? input.company.trim() : '',
    jobTitle: typeof input.jobTitle === 'string' ? input.jobTitle.trim() : '',
    appliedAt:
      typeof input.appliedAt === 'string' && input.appliedAt.trim()
        ? input.appliedAt.trim()
        : new Date().toISOString(),
    matchScore: clampMatchScore(input.matchScore),
    jdSummary:
      typeof input.jdSummary === 'string' ? input.jdSummary.trim().slice(0, 240) : ''
  }
  data.applications = normalizeApplications([...data.applications, record])
  saveAppData(data)
  return { ...record }
}

/** 按 id 删除一条投递；不存在则返回 false。 */
export function deleteApplication(id: string): boolean {
  const target = typeof id === 'string' ? id.trim() : ''
  if (!target) return false
  const data = loadAppData()
  const next = data.applications.filter((item) => item.id !== target)
  if (next.length === data.applications.length) return false
  data.applications = next
  saveAppData(data)
  return true
}
