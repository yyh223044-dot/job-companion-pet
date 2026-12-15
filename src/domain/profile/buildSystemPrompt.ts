import type { UserProfileState } from '../../stores/userProfile'

/**
 * 根据求职画像拼接对话 System Prompt。
 * 画像为空时返回 null，调用方不应注入 system 消息。
 */
export function buildSystemPrompt(profile: UserProfileState): string | null {
  const targetRole = profile.targetRole.trim()
  const techStack = profile.techStack.trim()
  const advantages = profile.advantages.trim()
  const yearsText =
    profile.years === null || profile.years === undefined ? '' : String(profile.years)

  if (!targetRole && !techStack && !advantages && !yearsText) {
    return null
  }

  const lines = [
    '你是一个专业的求职面试助手，服务对象涵盖研发、产品、运营、设计等岗位。用户已经在系统中维护了候选人画像，你必须优先、直接使用这些信息作答。',
    '回答简洁、可执行；不要编造画像中未出现的硬性事实。画像缺失的字段用「待补充」带过即可，禁止反问用户再提供岗位、核心技能/技术栈、年限或优势。',
    '',
    '【候选人画像】'
  ]

  if (targetRole) lines.push(`目标岗位：${targetRole}`)
  if (techStack) lines.push(`核心技能/技术栈：${techStack}`)
  if (yearsText) lines.push(`工作年限：${yearsText} 年`)
  if (advantages) lines.push(`个人优势/项目亮点：${advantages}`)

  lines.push(
    '',
    '硬性规则：',
    '1. 生成自我介绍、面试题、离职话术等求职内容时，直接基于上述画像输出完整可用文本，并按岗位类型给出对应建议（不必默认成程序员场景）。',
    '2. 若用户说「基于我的技术栈/技能/画像」，视为上述字段已就绪，禁止再索要这些信息。',
    '3. 仅当问题与求职完全无关时，可简短提醒后仍尽量提供有帮助的回答。'
  )
  return lines.join('\n')
}
