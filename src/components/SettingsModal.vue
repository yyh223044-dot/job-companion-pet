<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useApplicationsStore } from '../stores/applications'
import { useSettingsStore } from '../stores/settings'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  saved: []
}>()

const settingsStore = useSettingsStore()
const appsStore = useApplicationsStore()
const { aiBaseURL, aiApiKey, aiModel } = storeToRefs(settingsStore)
const { count: appliedCount } = storeToRefs(appsStore)

const form = reactive({
  baseURL: '',
  apiKey: '',
  model: ''
})

const saving = ref(false)
const saveError = ref<string | null>(null)
const saveHint = ref<string | null>(null)
const showApiKey = ref(false)

/** 用 store 中的设置刷新表单草稿。 */
function syncFromStore(): void {
  form.baseURL = aiBaseURL.value
  form.apiKey = aiApiKey.value
  form.model = aiModel.value
  saveError.value = null
  saveHint.value = null
}

watch(
  () => props.open,
  (open) => {
    if (open) syncFromStore()
  },
  { immediate: true }
)

/** 点击遮罩关闭设置弹层。 */
function onBackdropClick(): void {
  if (saving.value) return
  emit('close')
}

/** 校验并保存模型与窗口相关设置。 */
async function onSave(): Promise<void> {
  const baseURL = form.baseURL.trim()
  const apiKey = form.apiKey.trim()
  const model = form.model.trim()

  if (!baseURL || !apiKey || !model) {
    saveError.value = '请完整填写 baseURL、apiKey 与 model'
    saveHint.value = null
    return
  }

  saving.value = true
  saveError.value = null
  saveHint.value = null
  try {
    await settingsStore.patch({
      aiBaseURL: baseURL,
      aiApiKey: apiKey,
      aiModel: model
    })
    saveHint.value = '已保存到本地'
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
    <div v-if="open" class="settings-modal" role="dialog" aria-modal="true" aria-label="模型设置">
      <button class="settings-modal__backdrop" type="button" aria-label="关闭设置" @click="onBackdropClick" />

      <div class="settings-modal__panel">
        <header class="settings-modal__header">
          <h2 class="settings-modal__title">模型设置</h2>
          <button class="settings-modal__icon-btn" type="button" :disabled="saving" @click="emit('close')">
            关闭
          </button>
        </header>

        <p class="settings-modal__desc">
          OpenAI 兼容协议（DeepSeek 可用
          <code>https://api.deepseek.com</code>
          或
          <code>https://api.deepseek.com/v1</code>
          ）。密钥仅存本机。当前已投递
          {{ appliedCount }} 条（轻量记录，无看板）。
        </p>

        <label class="settings-field">
          <span class="settings-field__label">baseURL</span>
          <input
            v-model="form.baseURL"
            class="settings-field__input"
            type="url"
            autocomplete="off"
            spellcheck="false"
            placeholder="https://api.deepseek.com"
          />
        </label>

        <label class="settings-field">
          <span class="settings-field__label">apiKey</span>
          <div class="settings-field__row">
            <input
              v-model="form.apiKey"
              class="settings-field__input"
              :type="showApiKey ? 'text' : 'password'"
              autocomplete="off"
              spellcheck="false"
              placeholder="sk-..."
            />
            <button class="settings-modal__icon-btn" type="button" @click="showApiKey = !showApiKey">
              {{ showApiKey ? '隐藏' : '显示' }}
            </button>
          </div>
        </label>

        <label class="settings-field">
          <span class="settings-field__label">model</span>
          <input
            v-model="form.model"
            class="settings-field__input"
            type="text"
            autocomplete="off"
            spellcheck="false"
            placeholder="deepseek-chat"
          />
        </label>

        <p v-if="saveError" class="settings-modal__msg settings-modal__msg--error">{{ saveError }}</p>
        <p v-else-if="saveHint" class="settings-modal__msg">{{ saveHint }}</p>

        <footer class="settings-modal__footer">
          <button class="settings-btn settings-btn--ghost" type="button" :disabled="saving" @click="emit('close')">
            取消
          </button>
          <button class="settings-btn settings-btn--primary" type="button" :disabled="saving" @click="onSave">
            {{ saving ? '保存中…' : '保存' }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.settings-modal {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: grid;
  place-items: center;
  padding: 16px;
  box-sizing: border-box;
  font-family: 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.settings-modal__backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  margin: 0;
  padding: 0;
  /* 透明拦截层，取消黑色遮罩 */
  background: transparent;
  cursor: default;
}

.settings-modal__panel {
  position: relative;
  z-index: 1;
  width: min(360px, 100%);
  padding: 16px;
  border-radius: 14px;
  background: #fafbfc;
  border: 1px solid rgba(30, 40, 55, 0.1);
  box-shadow:
    0 1px 2px rgba(20, 28, 40, 0.06),
    0 8px 24px rgba(20, 28, 40, 0.1),
    0 20px 48px rgba(20, 28, 40, 0.14);
  color: #1c2430;
  box-sizing: border-box;
}

.settings-modal__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.settings-modal__title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  letter-spacing: 0.01em;
}

.settings-modal__desc {
  margin: 0 0 14px;
  font-size: 12px;
  line-height: 1.45;
  color: #5a6573;
}

.settings-modal__desc code {
  font-size: 11px;
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(28, 36, 48, 0.06);
}

.settings-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
}

.settings-field__label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: none;
  color: #6a7583;
}

.settings-field__row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.settings-field__input {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(30, 40, 55, 0.14);
  background: #fff;
  color: #1c2430;
  font-size: 13px;
  outline: none;
  box-sizing: border-box;
}

.settings-field__input:focus {
  border-color: rgba(40, 110, 180, 0.55);
  box-shadow: 0 0 0 3px rgba(40, 110, 180, 0.12);
}

.settings-modal__icon-btn {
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

.settings-modal__icon-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.settings-modal__msg {
  margin: 0 0 10px;
  font-size: 12px;
  color: #2f6b45;
}

.settings-modal__msg--error {
  color: #a33b3b;
}

.settings-modal__footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.settings-btn {
  height: 34px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 13px;
  cursor: pointer;
}

.settings-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.settings-btn--ghost {
  background: transparent;
  border-color: rgba(30, 40, 55, 0.12);
  color: #3a4656;
}

.settings-btn--primary {
  background: #1f2a37;
  color: #f5f7fa;
}

.settings-btn--primary:hover:not(:disabled) {
  background: #2b3848;
}
</style>
