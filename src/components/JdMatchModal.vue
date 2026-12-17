<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { isHighMatch, type JdMatchVerdict } from '../domain/jd/matchJD'
import { useApplicationsStore } from '../stores/applications'
import { useJdMatchStore } from '../stores/jdMatch'
import { usePetStore } from '../stores/pet'
import { useSettingsStore } from '../stores/settings'
import { useUserProfileStore } from '../stores/userProfile'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  openProfile: []
  openSettings: []
}>()

const jdStore = useJdMatchStore()
const appsStore = useApplicationsStore()
const petStore = usePetStore()
const settingsStore = useSettingsStore()
const profileStore = useUserProfileStore()
const { jdText, result, analyzing, error, canAnalyze } = storeToRefs(jdStore)
const {
  items: appItems,
  saving: recording,
  error: recordError,
  count: appliedCount
} = storeToRefs(appsStore)
const { aiChatConfig } = storeToRefs(settingsStore)
const { hasBasicProfile } = storeToRefs(profileStore)

const textareaRef = useTemplateRef<HTMLTextAreaElement>('textareaRef')
/** 当前匹配结果是否已点过「已投递」，避免重复写入。 */
const recordedForResult = ref(false)
const recordHint = ref<string | null>(null)
/** 结果卡上可手改的公司 / 岗位（记投递时优先用这两项） */
const editCompany = ref('')
const editJobTitle = ref('')
/** 极简投递回看列表是否展开 */
const listOpen = ref(false)
const deletingId = ref<string | null>(null)

/** 新记录在上 */
const listedApps = computed(() => [...appItems.value].reverse())

const verdictLabel = computed(() => {
  const map: Record<JdMatchVerdict, string> = {
    worth: '值得投',
    maybe: '勉强可投',
    skip: '不建议'
  }
  return result.value ? map[result.value.verdict] : ''
})

const verdictClass = computed(() => {
  if (!result.value) return ''
  return `jd-match__verdict--${result.value.verdict}`
})

const canRecord = computed(
  () => Boolean(result.value) && !analyzing.value && !recording.value && !recordedForResult.value
)

watch(
  () => props.open,
  (open) => {
    if (open) {
      petStore.setState('viewing_jd')
      void nextTickFocus()
      return
    }
    listOpen.value = false
    // 关闭贴 JD：回到对话监听态（面板从对话入口打开）
    if (petStore.state === 'viewing_jd' || petStore.state === 'happy' || petStore.state === 'thinking') {
      petStore.setState('listening')
    }
  }
)

watch(result, (next) => {
  recordedForResult.value = false
  recordHint.value = null
  editCompany.value = next?.company ?? ''
  editJobTitle.value = next?.jobTitle ?? ''
})

/** 打开弹层后聚焦 JD 输入框。 */
async function nextTickFocus(): Promise<void> {
  await Promise.resolve()
  textareaRef.value?.focus()
}

/** 点击遮罩关闭 JD 匹配弹层。 */
function onBackdropClick(): void {
  if (analyzing.value) return
  emit('close')
}

/** 发起 JD 与画像的匹配分析。 */
async function onAnalyze(): Promise<void> {
  if (!canAnalyze.value) return

  if (!hasBasicProfile.value) {
    if (!profileStore.ready) await profileStore.hydrate()
  }
  if (!hasBasicProfile.value) {
    jdStore.setError('请先在「画像」中填写并保存求职画像')
    emit('openProfile')
    return
  }

  petStore.setState('thinking')
  const matched = await jdStore.analyze(aiChatConfig.value)

  if (!matched) {
    petStore.setState('error')
    if (jdStore.error?.includes('设置中配置')) {
      emit('openSettings')
    }
    return
  }

  petStore.setState(isHighMatch(matched) ? 'happy' : 'idle')
}

/** 清空职位 JD 文本与匹配结果。 */
function onClearJd(): void {
  if (analyzing.value) return
  jdStore.clearAll()
  recordedForResult.value = false
  recordHint.value = null
  editCompany.value = ''
  editJobTitle.value = ''
  if (props.open) petStore.setState('viewing_jd')
  void nextTickFocus()
}

/** 将当前匹配结果记入已投递。 */
async function onRecordApplied(): Promise<void> {
  const match = result.value
  if (!match || !canRecord.value) return

  const saved = await appsStore.recordFromMatch(match, jdText.value, {
    company: editCompany.value,
    jobTitle: editJobTitle.value
  })
  if (!saved) {
    recordHint.value = null
    return
  }
  // 回写兜底后的最终文案，避免界面仍显示空/未识别
  editCompany.value = saved.company
  editJobTitle.value = saved.jobTitle
  recordedForResult.value = true
  recordHint.value = `已记入投递（共 ${appsStore.count} 条）`
  listOpen.value = true
}

/** 展开已投递列表。 */
function openAppList(): void {
  listOpen.value = true
}

/** 切换已投递列表显隐。 */
function toggleAppList(): void {
  listOpen.value = !listOpen.value
}

/** 格式化投递时间为本地可读字符串。 */
function formatAppliedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

/** 删除一条投递记录。 */
async function onDeleteApp(id: string): Promise<void> {
  if (deletingId.value) return
  deletingId.value = id
  try {
    const ok = await appsStore.removeById(id)
    if (ok && recordedForResult.value) {
      recordHint.value =
        appsStore.count > 0 ? `已记入投递（共 ${appsStore.count} 条）` : null
    }
    if (appsStore.count === 0) listOpen.value = false
  } finally {
    deletingId.value = null
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="jd-match-modal" role="dialog" aria-modal="true" aria-label="贴 JD 匹配">
      <button
        class="jd-match-modal__backdrop"
        type="button"
        aria-label="关闭贴 JD"
        @click="onBackdropClick"
      />

      <div class="jd-match-modal__panel" :class="{ 'jd-match-modal__panel--busy': analyzing }">
        <header class="jd-match-modal__header">
          <h2 class="jd-match-modal__title">贴 JD 匹配</h2>
          <button
            class="jd-match-modal__icon-btn"
            type="button"
            :disabled="analyzing"
            @click="emit('close')"
          >
            关闭
          </button>
        </header>

        <p class="jd-match-modal__desc">
          粘贴职位描述，对照已保存的求职画像做匹配度分析。
          <button
            class="jd-match-modal__count-link"
            type="button"
            :disabled="appliedCount === 0"
            :title="appliedCount === 0 ? '暂无投递记录' : '查看已投递列表'"
            @click="toggleAppList"
          >
            已投递 {{ appliedCount }} 条
          </button>
        </p>

        <label class="jd-field">
          <span class="jd-field__label">职位 JD</span>
          <textarea
            ref="textareaRef"
            v-model="jdText"
            class="jd-field__textarea"
            rows="8"
            :disabled="analyzing"
            spellcheck="false"
            placeholder="从招聘网站复制完整 JD 粘贴到这里…"
          />
        </label>

        <p v-if="error" class="jd-match-modal__msg jd-match-modal__msg--error">{{ error }}</p>
        <p v-else-if="recordError" class="jd-match-modal__msg jd-match-modal__msg--error">
          {{ recordError }}
        </p>
        <p v-else-if="recordHint" class="jd-match-modal__msg">
          <button class="jd-match-modal__hint-link" type="button" @click="openAppList">
            {{ recordHint }}
          </button>
        </p>

        <section v-if="listOpen" class="jd-apps" aria-label="已投递列表">
          <header class="jd-apps__header">
            <h3 class="jd-apps__title">投递记录</h3>
            <button class="jd-match-modal__icon-btn" type="button" @click="listOpen = false">
              收起
            </button>
          </header>
          <p v-if="listedApps.length === 0" class="jd-apps__empty">暂无记录</p>
          <ul v-else class="jd-apps__list">
            <li v-for="item in listedApps" :key="item.id" class="jd-apps__item">
              <div class="jd-apps__main">
                <p class="jd-apps__company">{{ item.company }} · {{ item.jobTitle }}</p>
                <p class="jd-apps__meta">
                  {{ formatAppliedAt(item.appliedAt) }} · 匹配 {{ item.matchScore }}%
                </p>
              </div>
              <button
                class="jd-apps__delete"
                type="button"
                :disabled="deletingId === item.id"
                title="删除此条"
                @click="onDeleteApp(item.id)"
              >
                {{ deletingId === item.id ? '…' : '删除' }}
              </button>
            </li>
          </ul>
        </section>

        <footer class="jd-match-modal__footer">
          <button
            class="jd-btn jd-btn--ghost"
            type="button"
            :disabled="analyzing || (!jdText.trim() && !result)"
            title="清空职位 JD 与匹配结果"
            @click="onClearJd"
          >
            清空JD
          </button>
          <button
            class="jd-btn jd-btn--primary"
            type="button"
            :disabled="!canAnalyze"
            @click="onAnalyze"
          >
            {{ analyzing ? '分析中…' : '开始匹配' }}
          </button>
        </footer>

        <section v-if="result" class="jd-result" aria-live="polite">
          <div class="jd-result__score-row">
            <div class="jd-result__score">
              <span class="jd-result__score-num">{{ result.matchScore }}</span>
              <span class="jd-result__score-unit">%</span>
            </div>
            <div class="jd-result__meta">
              <span class="jd-match__verdict" :class="verdictClass">{{ verdictLabel }}</span>
              <div class="jd-result__edit-row">
                <label class="jd-result__edit">
                  <span class="jd-result__edit-label">公司</span>
                  <input
                    v-model="editCompany"
                    class="jd-result__edit-input"
                    type="text"
                    :disabled="recording || recordedForResult"
                    maxlength="80"
                    placeholder="可点击修改公司名"
                    autocomplete="off"
                    spellcheck="false"
                  />
                </label>
                <label class="jd-result__edit">
                  <span class="jd-result__edit-label">岗位</span>
                  <input
                    v-model="editJobTitle"
                    class="jd-result__edit-input"
                    type="text"
                    :disabled="recording || recordedForResult"
                    maxlength="80"
                    placeholder="可点击修改岗位名"
                    autocomplete="off"
                    spellcheck="false"
                  />
                </label>
              </div>
            </div>
          </div>

          <p v-if="result.advice" class="jd-result__advice">{{ result.advice }}</p>

          <div v-if="result.matchPoints.length" class="jd-result__block">
            <h3 class="jd-result__heading">核心匹配点</h3>
            <ul class="jd-result__list">
              <li v-for="(item, index) in result.matchPoints" :key="`m-${index}`">{{ item }}</li>
            </ul>
          </div>

          <div v-if="result.missingSkills.length" class="jd-result__block">
            <h3 class="jd-result__heading">缺失 / 弱项</h3>
            <ul class="jd-result__list">
              <li v-for="(item, index) in result.missingSkills" :key="`s-${index}`">{{ item }}</li>
            </ul>
          </div>

          <div v-if="result.interviewTips.length" class="jd-result__block">
            <h3 class="jd-result__heading">面试建议</h3>
            <ul class="jd-result__list">
              <li v-for="(item, index) in result.interviewTips" :key="`t-${index}`">{{ item }}</li>
            </ul>
          </div>

          <div class="jd-result__actions">
            <button
              class="jd-btn jd-btn--record"
              type="button"
              :disabled="!canRecord"
              @click="onRecordApplied"
            >
              {{
                recordedForResult
                  ? '已记录'
                  : recording
                    ? '记录中…'
                    : '已投递'
              }}
            </button>
          </div>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.jd-match-modal {
  position: fixed;
  inset: 0;
  z-index: 46;
  display: grid;
  place-items: center;
  padding: 16px;
  box-sizing: border-box;
  font-family: 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.jd-match-modal__backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  margin: 0;
  padding: 0;
  background: transparent;
  cursor: default;
}

.jd-match-modal__panel {
  position: relative;
  z-index: 1;
  width: min(400px, 100%);
  max-height: min(680px, calc(100vh - 24px));
  overflow: auto;
  padding: 14px 16px 16px;
  border-radius: 14px;
  background: rgba(250, 251, 252, 0.98);
  border: 1px solid rgba(30, 40, 55, 0.1);
  box-shadow: 0 12px 40px rgba(20, 28, 40, 0.16);
  color: #1c2430;
  box-sizing: border-box;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.jd-match-modal__panel::-webkit-scrollbar {
  width: 0;
  height: 0;
}

.jd-match-modal__panel--busy {
  cursor: progress;
}

.jd-match-modal__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.jd-match-modal__title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}

.jd-match-modal__desc {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.45;
  color: #5a6573;
}

.jd-match-modal__count-link,
.jd-match-modal__hint-link {
  border: 0;
  padding: 0;
  margin: 0;
  background: transparent;
  color: #2f6f9f;
  font: inherit;
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.jd-match-modal__count-link:disabled {
  color: #5a6573;
  font-weight: 400;
  text-decoration: none;
  cursor: default;
}

.jd-apps {
  margin: 0 0 10px;
  padding: 10px;
  border-radius: 10px;
  background: #f3f5f8;
  border: 1px solid rgba(30, 40, 55, 0.08);
}

.jd-apps__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.jd-apps__title {
  margin: 0;
  font-size: 12px;
  font-weight: 650;
  color: #1c2430;
}

.jd-apps__empty {
  margin: 0;
  font-size: 12px;
  color: #6a7583;
}

.jd-apps__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 180px;
  overflow: auto;
}

.jd-apps__item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 8px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid rgba(30, 40, 55, 0.06);
}

.jd-apps__main {
  min-width: 0;
  flex: 1;
}

.jd-apps__company {
  margin: 0 0 2px;
  font-size: 12px;
  font-weight: 650;
  color: #1c2430;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.jd-apps__meta {
  margin: 0;
  font-size: 11px;
  color: #6a7583;
}

.jd-apps__delete {
  flex-shrink: 0;
  border: 0;
  border-radius: 6px;
  padding: 4px 8px;
  background: #fdecea;
  color: #b42318;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.jd-apps__delete:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.jd-match-modal__icon-btn {
  border: 0;
  border-radius: 8px;
  padding: 6px 10px;
  background: #eef1f5;
  color: #3a4656;
  font-size: 12px;
  cursor: pointer;
}

.jd-match-modal__icon-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.jd-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 10px;
}

.jd-field__label {
  font-size: 11px;
  font-weight: 600;
  color: #6a7583;
}

.jd-field__textarea {
  width: 100%;
  border-radius: 8px;
  border: 1px solid rgba(30, 40, 55, 0.14);
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.45;
  color: #1c2430;
  background: #fff;
  resize: vertical;
  box-sizing: border-box;
  font-family: inherit;
}

.jd-field__textarea:disabled {
  opacity: 0.7;
  background: #f5f7fa;
}

.jd-match-modal__msg {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.4;
  color: #2f6f9f;
}

.jd-match-modal__msg--error {
  color: #b42318;
}

.jd-match-modal__footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-bottom: 4px;
}

.jd-btn {
  border: 0;
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.jd-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.jd-btn--ghost {
  background: #eef1f5;
  color: #3a4656;
}

.jd-btn--primary {
  background: #2f6f9f;
  color: #fff;
}

.jd-btn--record {
  background: #1b7a3d;
  color: #fff;
}

.jd-result {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid rgba(30, 40, 55, 0.08);
}

.jd-result__score-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}

.jd-result__score {
  display: flex;
  align-items: baseline;
  gap: 2px;
  min-width: 64px;
}

.jd-result__score-num {
  font-size: 28px;
  font-weight: 700;
  line-height: 1;
  color: #1c2430;
}

.jd-result__score-unit {
  font-size: 13px;
  color: #6a7583;
}

.jd-result__meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.jd-match__verdict {
  display: inline-flex;
  align-self: flex-start;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 650;
}

.jd-match__verdict--worth {
  background: #e6f6ec;
  color: #1b7a3d;
}

.jd-match__verdict--maybe {
  background: #fff4e0;
  color: #9a6700;
}

.jd-match__verdict--skip {
  background: #fdecea;
  color: #b42318;
}

.jd-result__edit-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.jd-result__edit {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.jd-result__edit-label {
  flex-shrink: 0;
  width: 28px;
  font-size: 11px;
  font-weight: 600;
  color: #6a7583;
}

.jd-result__edit-input {
  flex: 1;
  min-width: 0;
  border-radius: 6px;
  border: 1px solid rgba(30, 40, 55, 0.14);
  padding: 4px 8px;
  font-size: 12px;
  color: #1c2430;
  background: #fff;
  box-sizing: border-box;
  font-family: inherit;
}

.jd-result__edit-input:disabled {
  opacity: 0.72;
  background: #f5f7fa;
}

.jd-result__advice {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.45;
  color: #1c2430;
  font-weight: 600;
}

.jd-result__block {
  margin-bottom: 10px;
}

.jd-result__heading {
  margin: 0 0 4px;
  font-size: 11px;
  font-weight: 650;
  color: #6a7583;
}

.jd-result__list {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.5;
  color: #2a3442;
}

.jd-result__actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 4px;
}
</style>
