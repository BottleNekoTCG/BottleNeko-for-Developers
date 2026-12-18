<script setup>
import { t, Message } from './i18n.js'
import { computed, ref } from 'vue'
import { BookOpen, Check, Clipboard, LockKeyhole, RefreshCcw } from '@lucide/vue'
import { recoveryPath, recoveryTitle } from '../shared/token-recovery.mjs'
import { copyText, dateTime, number, request } from './client.js'

const props = defineProps({ initial: { type: Object, required: true }, bearer: { type: String, required: true } })
const emit = defineEmits(['lock'])
const app = ref(props.initial)
const website = ref('')
const busy = ref(false)
const usageError = ref('')
const sdkError = ref('')
const copied = ref(false)
const states = computed(() => ({ available: t('尚未啟用'), active: t('已啟用'), locked: t('已停用'), disabled: t('尚未開放') }))

function handleError(error, field) {
  if (error.status === 401) emit('lock', error.message)
  else field.value = error.retryAfter ? error.message + ' ' + t('請在 {0} 秒後再試。', error.retryAfter) : error.message
}

async function refresh() {
  if (busy.value) return
  busy.value = true
  usageError.value = ''
  try {
    app.value = await request('/api/developer', { token: props.bearer })
    copied.value = false
    sdkError.value = ''
  } catch (error) { handleError(error, usageError) }
  finally { busy.value = false }
}

async function register() {
  if (busy.value || app.value.popupRegistration !== 'available') return
  const origin = website.value.trim().replace(/\/$/, '')
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:' || url.origin !== origin || url.hostname.includes('*')) throw new Error()
  } catch {
    sdkError.value = t('請填入完整的 HTTPS 網站來源，例如 https://shop.example.com，不可包含路徑、查詢參數、帳密或萬用字元。')
    return
  }
  sdkError.value = ''
  busy.value = true
  try {
    const result = await request('/api/developer/sdk', { method: 'POST', token: props.bearer, body: { origin } })
    app.value = { ...app.value, ...result }
    website.value = ''
  } catch (error) { handleError(error, sdkError) }
  finally { busy.value = false }
}

async function copyId() {
  sdkError.value = ''
  try {
    await copyText(app.value.oauthPopupClientId)
    copied.value = true
  } catch (error) { sdkError.value = error.message }
}
</script>

<template>
  <main class="public-main docs-open developer-panel">
    <header class="docs-heading">
      <div><h1>{{ t('開發者管理') }}</h1><p><Message text="應用名稱 · {0}"><bdi>{{ app.label }}</bdi></Message></p></div>
      <div class="heading-actions">
        <a class="button secondary" href="/docs"><BookOpen :size="16" /> {{ t('開啟 API 文件') }}</a>
        <button class="button subtle" @click="emit('lock')"><LockKeyhole :size="16" /> {{ t('鎖定管理') }}</button>
      </div>
    </header>
    <p class="name-help"><Message text="{0}{1} 時，請填寫申請確認信中的應用名稱，並驗證原聯絡信箱。"><strong>{{ t('請保存應用名稱。') }}</strong><a class="text-link" :href="recoveryPath">{{ t(recoveryTitle) }}</a></Message></p>
    <section class="surface article docs-limits">
      <div class="panel-title">
        <h2>{{ t('用量與配額') }}</h2>
        <button class="button subtle" :disabled="busy" @click="refresh"><RefreshCcw :size="15" /> {{ t('更新用量') }}</button>
      </div>
      <dl>
        <div v-for="(label, key) in { perMinute: t('每分鐘'), perDay: t('每日') }" :key="key">
          <dt><Message text="{0}已用／上限">{{ label }}</Message></dt>
          <dd><Message text="{0} / {1} 次"><span>{{ number(app.usage.limits[key].used) }}</span>{{ number(app.usage.limits[key].limit) }}</Message></dd>
          <dd><small><Message text="剩餘 {0} 次">{{ number(app.usage.limits[key].remaining) }}</Message></small></dd>
        </div>
        <div><dt>{{ t('Token 到期時間') }}</dt><dd>{{ app.expiresAt ? dateTime(app.expiresAt) : t('未設定') }}</dd></div>
      </dl>
      <p v-if="usageError" class="feedback error" role="alert">{{ usageError }}</p>
    </section>
    <section class="surface article" id="developer-sdk">
      <div class="panel-title">
        <h2>{{ t('貓罐子登入') }}</h2>
        <span role="status" :class="{ enabled: app.popupRegistration === 'active' }">{{ states[app.popupRegistration] }}</span>
      </div>
      <p>{{ t('訪客登入並同意後，網站可唯讀取得該帳號的公開及私人 WS 牌組摘要，限核准用途。') }}</p>
      <form v-if="app.popupRegistration === 'available'" class="stack article-actions" @submit.prevent="register">
        <label for="sdk-origin">{{ t('登入網站來源') }}</label>
        <input id="sdk-origin" v-model="website" type="url" required maxlength="500" placeholder="https://shop.example.com" :disabled="busy" spellcheck="false" autocapitalize="none" autocomplete="off" aria-describedby="sdk-notice" />
        <p id="sdk-notice">{{ t('請只登記你控制的 HTTPS 網站，填入登入按鈕所在的網域，不含路徑。送出後立即啟用，無須另行審核。首次綁定後如需變更，請聯絡管理員。') }}</p>
        <button type="submit" class="button primary" :disabled="busy">{{ t('申請並啟用貓罐子登入') }}</button>
      </form>
      <p v-if="app.popupRegistration === 'disabled'">{{ t('此環境尚未開放貓罐子登入。') }}</p>
      <p v-if="app.popupRegistration === 'locked'">{{ t('管理員已停用此功能。若要重新啟用，請聯絡管理員。') }}</p>
      <template v-if="app.oauthPopupClientId">
        <dl class="application-details">
          <div><dt>{{ t('登入網站來源') }}</dt><dd><code>{{ app.oauthPopupOrigin }}</code></dd></div>
          <div><dt>SDK clientId</dt><dd><code>{{ app.oauthPopupClientId }}</code></dd></div>
        </dl>
        <button class="button secondary" @click="copyId"><Check v-if="copied" :size="16" /><Clipboard v-else :size="16" /> {{ copied ? t('已複製') : t('複製 clientId') }}</button>
        <p>{{ t('「API 文件」的 SDK 範例已帶入這組公開 clientId。變更來源請聯絡管理員，切勿將開發者 token 放入網站程式碼。') }}</p>
      </template>
      <p v-if="app.popupRegistration === 'locked' || app.oauthPopupClientId"><Message text="管理員信箱 {0}"><a class="text-link" href="mailto:bottleneko2021@gmail.com">bottleneko2021@gmail.com</a></Message></p>
      <p v-if="sdkError" class="feedback error" role="alert">{{ sdkError }}</p>
    </section>
  </main>
</template>

<style scoped>
.developer-panel { max-width: 800px; overflow-wrap: anywhere; }
.panel-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.panel-title h2, .panel-title .button { margin: 0; }
.panel-title span { color: #573999; background: var(--accent-light); font-weight: 650; font-size: 13px; padding: 4px 10px; border-radius: 20px; }
.panel-title .enabled { color: #157355; background: #e4f7ef; }
.stack { grid-template-columns: minmax(0, 1fr); }
.stack button { justify-self: start; }
.docs-limits dd small { font-weight: 400; }
@media (max-width: 480px) {
  .stack button { justify-self: stretch; min-height: 44px; }
}
</style>
