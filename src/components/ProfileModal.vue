<script setup lang="ts">
import { computed, reactive, ref, useTemplateRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { extractTextFromFile } from '../utils/extractTextFromFile'
import { usePetStore } from '../stores/pet'
import { useSettingsStore } from '../stores/settings'
import { useUserProfileStore } from '../stores/userProfile'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  saved: []
}>()

const profileStore = useUserProfileStore()
const settingsStore = useSettingsStore()
const petStore = usePetStore()
const { targetRole, techStack, years, advantages } = storeToRefs(profileStore)
const { aiChatConfig } = storeToRefs(settingsStore)

const form = reactive({
  targetRole: '',
  techStack: '',
  yearsText: '',
  advantages: ''
})

/** 提取出的简历纯文本，不渲染到页面，只传给 parseResumeToProfile */
const resumeTextHidden = ref('')
const resumeFileName = ref('')

const saving = ref(false)
const parsing = ref(false)
const dragOver = ref(false)
const saveError = ref<string | null>(null)
const saveHint = ref<string | null>(null)

const fileInputRef = useTemplateRef<HTMLInputElement>('fileInputRef')

const formLocked = computed(() => saving.value || parsing.value)
const petStateBeforeParse = ref<
  'idle' | 'listening' | 'thinking' | 'error' | 'viewing_jd' | 'happy' | null
>(null)

/** 用 store 中的画像刷新表单草稿。 */
function syncFromStore(): void {
  form.targetRole = targetRole.value
  form.techStack = techStack.value
  form.yearsText = years.value === null || years.value === undefined ? '' : String(years.value)
  form.advantages = advantages.value
  saveError.value = null
  saveHint.value = null
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      syncFromStore()
      return
    }
    // 关闭时若仍在解析，恢复宠物态
    if (parsing.value) {
      parsing.value = false
      restorePetState()
    }
  },
  { immediate: true }
)

/** 解析年限输入：数字 / null / invalid。 */
function parseYears(text: string): number | null | 'invalid' {
  const trimmed = text.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return 'invalid'
  return Math.round(num * 10) / 10
}

/** 点击遮罩关闭画像弹层。 */
function onBackdropClick(): void {
  if (formLocked.value) return
  emit('close')
}

/** 解析简历前把桌宠切到 thinking。 */
function beginPetThinking(): void {
  petStateBeforeParse.value = petStore.state
  petStore.setState('thinking')
}

/** 结束后恢复桌宠先前状态。 */
function restorePetState(): void {
  const prev = petStateBeforeParse.value
  petStateBeforeParse.value = null
  if (prev === 'thinking') {
    petStore.setState('listening')
    return
  }
  if (prev) {
    petStore.setState(prev)
    return
  }
  petStore.setState('listening')
}

/** 打开本机简历文件选择器。 */
function openFilePicker(): void {
  if (formLocked.value) return
  fileInputRef.value?.click()
}

/** 处理文件选择结果并开始解析。 */
function onFileInputChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void handleResumeFile(file)
}

/** 拖放简历文件到投放区。 */
function onDrop(event: DragEvent): void {
  event.preventDefault()
  dragOver.value = false
  if (formLocked.value) return
  const file = event.dataTransfer?.files?.[0]
  if (file) void handleResumeFile(file)
}

/** 拖放悬停时高亮投放区。 */
function onDragOver(event: DragEvent): void {
  event.preventDefault()
  if (formLocked.value) return
  dragOver.value = true
}

/** 拖放离开时取消高亮。 */
function onDragLeave(): void {
  dragOver.value = false
}

/** 判断是否为允许的简历扩展名。 */
function isAllowedResume(file: File): boolean {
  const name = file.name.toLowerCase()
  return name.endsWith('.pdf') || name.endsWith('.docx') || name.endsWith('.txt')
}

/** 提取文本并调用模型填充画像草案。 */
async function handleResumeFile(file: File): Promise<void> {
  if (!isAllowedResume(file)) {
    saveHint.value = null
    saveError.value = '仅支持 PDF / DOCX / TXT'
    return
  }

  parsing.value = true
  saveError.value = null
  saveHint.value = null
  resumeFileName.value = file.name
  beginPetThinking()

  try {
    // 纯文本仅存隐藏变量，不展示到页面
    resumeTextHidden.value = await extractTextFromFile(file)

    const draft = await profileStore.parseResumeToProfile(
      resumeTextHidden.value,
      aiChatConfig.value
    )
    form.targetRole = draft.targetRole
    form.techStack = draft.techStack
    form.yearsText = draft.years === null || draft.years === undefined ? '' : String(draft.years)
    form.advantages = draft.advantages
    saveHint.value = '解析成功，请核对'
  } catch (error) {
    saveHint.value = null
    saveError.value = error instanceof Error ? error.message : '简历解析失败'
  } finally {
    parsing.value = false
    restorePetState()
  }
}

/** 校验并保存画像到主进程。 */
async function onSave(): Promise<void> {
  if (formLocked.value) return

  const yearsValue = parseYears(form.yearsText)
  if (yearsValue === 'invalid') {
    saveError.value = '工作年限请填写非负数字，或留空'
    saveHint.value = null
    return
  }

  saving.value = true
  saveError.value = null
  saveHint.value = null
  try {
    const saved = await profileStore.save({
      targetRole: form.targetRole.trim(),
      techStack: form.techStack.trim(),
      years: yearsValue,
      advantages: form.advantages.trim()
    })
    if (!saved) {
      saveError.value = '保存失败，已尝试写入本地备份'
      return
    }
    saveHint.value = '画像已保存'
    emit('saved')
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : '保存失败'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="profile-modal" role="dialog" aria-modal="true" aria-label="求职画像">
      <button
        class="profile-modal__backdrop"
        type="button"
        aria-label="关闭画像"
        @click="onBackdropClick"
      />

      <div class="profile-modal__panel" :class="{ 'profile-modal__panel--locked': formLocked }">
        <header class="profile-modal__header">
          <h2 class="profile-modal__title">求职画像</h2>
          <button
            class="profile-modal__icon-btn"
            type="button"
            :disabled="formLocked"
            @click="emit('close')"
          >
            关闭
          </button>
        </header>

        <p class="profile-modal__desc">可手填，或上传简历由 AI 生成可编辑草案后确认保存。</p>

        <input
          ref="fileInputRef"
          class="profile-upload__input"
          type="file"
          accept=".pdf,.docx,.txt,application/pdf,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          @change="onFileInputChange"
        />

        <button
          class="profile-upload"
          type="button"
          :class="{ 'profile-upload--drag': dragOver, 'profile-upload--busy': parsing }"
          :disabled="formLocked"
          @click="openFilePicker"
          @dragover="onDragOver"
          @dragleave="onDragLeave"
          @drop="onDrop"
        >
          <span class="profile-upload__title">
            {{ parsing ? '简历解析中…' : '上传简历（PDF / DOCX / TXT）' }}
          </span>
          <span class="profile-upload__hint">
            {{
              parsing
                ? '正在提取文本并由模型生成画像草案'
                : resumeFileName
                  ? `已选择：${resumeFileName}（可重新上传）`
                  : '点击或拖拽文件到此处，上限 5MB'
            }}
          </span>
        </button>

        <fieldset class="profile-form" :disabled="formLocked">
          <label class="profile-field">
            <span class="profile-field__label">目标岗位</span>
            <input
              v-model="form.targetRole"
              class="profile-field__input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              placeholder="例如：高级前端开发"
            />
          </label>

          <label class="profile-field">
            <span class="profile-field__label">核心技能 / 技术栈</span>
            <input
              v-model="form.techStack"
              class="profile-field__input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              placeholder="例如：Vue3, TypeScript, Axure, Figma, 数据分析等"
            />
          </label>

          <label class="profile-field">
            <span class="profile-field__label">工作年限</span>
            <input
              v-model="form.yearsText"
              class="profile-field__input"
              type="text"
              inputmode="decimal"
              autocomplete="off"
              spellcheck="false"
              placeholder="例如：3 或 3.5，可留空"
            />
          </label>

          <label class="profile-field">
            <span class="profile-field__label">个人优势 / 项目亮点</span>
            <textarea
              v-model="form.advantages"
              class="profile-field__textarea"
              rows="4"
              spellcheck="false"
              placeholder="例如：主导过桌面端 Electron 重构，熟悉性能优化与工程化…"
            />
          </label>
        </fieldset>

        <p v-if="saveError" class="profile-modal__msg profile-modal__msg--error">{{ saveError }}</p>
        <p v-else-if="saveHint" class="profile-modal__msg">{{ saveHint }}</p>

        <footer class="profile-modal__footer">
          <button
            class="profile-btn profile-btn--ghost"
            type="button"
            :disabled="formLocked"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            class="profile-btn profile-btn--primary"
            type="button"
            :disabled="formLocked"
            @click="onSave"
          >
            {{ saving ? '保存中…' : '保存画像' }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.profile-modal {
  position: fixed;
  inset: 0;
  z-index: 45;
  display: grid;
  place-items: center;
  padding: 16px;
  box-sizing: border-box;
  font-family: 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.profile-modal__backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  margin: 0;
  padding: 0;
  background: transparent;
  cursor: default;
}

.profile-modal__panel {
  position: relative;
  z-index: 1;
  width: min(380px, 100%);
  max-height: min(620px, calc(100vh - 24px));
  overflow: auto;
  padding: 14px 16px 16px;
  border-radius: 14px;
  background: rgba(250, 251, 252, 0.98);
  border: 1px solid rgba(30, 40, 55, 0.1);
  box-shadow: 0 12px 40px rgba(20, 28, 40, 0.16);
  color: #1c2430;
  box-sizing: border-box;
  /* 保留滚动能力，隐藏刺眼滑块 */
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.profile-modal__panel::-webkit-scrollbar {
  width: 0;
  height: 0;
}

.profile-modal__panel--locked {
  cursor: progress;
}

.profile-modal__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.profile-modal__title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}

.profile-modal__desc {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.45;
  color: #5a6573;
}

.profile-upload__input {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}

.profile-upload {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  margin: 0 0 10px;
  padding: 12px 10px;
  border-radius: 10px;
  border: 1px dashed rgba(30, 40, 55, 0.22);
  background: #f3f5f8;
  color: #3a4656;
  cursor: pointer;
  box-sizing: border-box;
  text-align: center;
}

.profile-upload:hover:not(:disabled) {
  border-color: rgba(40, 110, 180, 0.45);
  background: #eef4fa;
}

.profile-upload:disabled {
  opacity: 0.72;
  cursor: not-allowed;
}

.profile-upload--drag {
  border-color: rgba(40, 110, 180, 0.55);
  background: #e8f1fb;
}

.profile-upload--busy {
  border-style: solid;
  border-color: rgba(47, 111, 159, 0.35);
  background: #eef6fb;
}

.profile-upload__title {
  font-size: 13px;
  font-weight: 650;
  color: #1c2430;
}

.profile-upload__hint {
  font-size: 11px;
  line-height: 1.4;
  color: #6a7583;
}

.profile-form {
  margin: 0;
  padding: 0;
  border: 0;
  min-inline-size: 0;
}

.profile-form:disabled {
  opacity: 0.62;
}

.profile-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 10px;
}

.profile-field__label {
  font-size: 11px;
  font-weight: 600;
  color: #6a7583;
}

.profile-field__input,
.profile-field__textarea {
  width: 100%;
  border-radius: 8px;
  border: 1px solid rgba(30, 40, 55, 0.14);
  background: #fff;
  color: #1c2430;
  font: inherit;
  font-size: 13px;
  outline: none;
  box-sizing: border-box;
}

.profile-field__input {
  height: 34px;
  padding: 0 10px;
}

.profile-field__textarea {
  resize: vertical;
  min-height: 72px;
  max-height: 120px;
  padding: 8px 10px;
  line-height: 1.45;
}

.profile-field__input:focus,
.profile-field__textarea:focus {
  border-color: rgba(40, 110, 180, 0.55);
  box-shadow: 0 0 0 3px rgba(40, 110, 180, 0.12);
}

.profile-modal__icon-btn {
  flex: none;
  height: 34px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(30, 40, 55, 0.12);
  background: rgba(255, 255, 255, 0.9);
  color: #3a4656;
  font-size: 12px;
  cursor: pointer;
}

.profile-modal__icon-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.profile-modal__msg {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.4;
  color: #2f6b45;
}

.profile-modal__msg--error {
  color: #a33b3b;
}

.profile-modal__footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.profile-btn {
  height: 34px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 13px;
  cursor: pointer;
}

.profile-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.profile-btn--ghost {
  background: transparent;
  border-color: rgba(30, 40, 55, 0.12);
  color: #3a4656;
}

.profile-btn--primary {
  background: #1f2a37;
  color: #f5f7fa;
}

.profile-btn--primary:hover:not(:disabled) {
  background: #2b3848;
}
</style>
