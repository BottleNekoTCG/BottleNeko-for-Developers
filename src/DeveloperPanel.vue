<script setup>
import { ref } from 'vue'
import { BookOpen, Check, Clipboard, LockKeyhole, RefreshCcw } from '@lucide/vue'
import { recoveryPath } from '../shared/token-recovery.mjs'
import { copyText, dateTime, number, request } from './client.js'

const props = defineProps({ initial: { type: Object, required: true }, bearer: { type: String, required: true } })
const emit = defineEmits(['lock'])
const app = ref(props.initial)
const website = ref('')
const busy = ref(false)
const usageError = ref('')
const sdkError = ref('')
const copied = ref(false)
const states = { available: '尚未啟用', active: '已啟用', locked: '已停用', disabled: '尚未開放' }

function handleError(error, field) {
  if (error.status === 401) emit('lock', error.message)
  else field.value = error.retryAfter ? `${error.message} 請在 ${error.retryAfter} 秒後再試。` : error.message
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
    sdkError.value = '請填入完整的 HTTPS 網站來源，例如 https://shop.example.com，不可包含路徑、查詢參數、帳密或萬用字元。'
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
      <div><h1>開發者管理</h1><p>應用名稱 · <bdi>{{ app.label }}</bdi></p></div>
      <div class="heading-actions">
        <a class="button secondary" href="/docs"><BookOpen :size="16" /> 開啟 API 文件</a>
        <button class="button subtle" @click="emit('lock')"><LockKeyhole :size="16" /> 鎖定管理</button>
      </div>
    </header>
    <p class="name-help"><strong>請保存應用名稱。</strong><a class="text-link" :href="recoveryPath">自助換發 token</a> 需要原申請名稱及原聯絡信箱。舊名稱若有不同，請以申請確認信為準。</p>
    <section class="surface article docs-limits">
      <div class="panel-title">
        <h2>用量與配額</h2>
        <button class="button subtle" :disabled="busy" @click="refresh"><RefreshCcw :size="15" /> 更新用量</button>
      </div>
      <dl>
        <div v-for="(label, key) in { perMinute: '每分鐘', perDay: '每日' }" :key="key">
          <dt>{{ label }}已用／上限</dt>
          <dd>{{ number(app.usage.limits[key].used) }} / {{ number(app.usage.limits[key].limit) }} 次</dd>
          <dd><small>剩餘 {{ number(app.usage.limits[key].remaining) }} 次</small></dd>
        </div>
        <div><dt>Token 到期時間</dt><dd>{{ app.expiresAt ? dateTime(app.expiresAt) : '未設定' }}</dd></div>
      </dl>
      <p v-if="usageError" class="feedback error" role="alert">{{ usageError }}</p>
    </section>
    <section class="surface article" id="developer-sdk">
      <div class="panel-title">
        <h2>貓罐子登入</h2>
        <span role="status" :class="{ enabled: app.popupRegistration === 'active' }">{{ states[app.popupRegistration] }}</span>
      </div>
      <p>訪客登入並同意後，網站可唯讀取得該帳號的公開及私人 WS 牌組摘要，限核准用途。</p>
      <form v-if="app.popupRegistration === 'available'" class="stack article-actions" @submit.prevent="register">
        <label for="sdk-origin">登入網站來源</label>
        <input id="sdk-origin" v-model="website" type="url" required maxlength="500" placeholder="https://shop.example.com" :disabled="busy" spellcheck="false" autocapitalize="none" autocomplete="off" aria-describedby="sdk-notice" />
        <p id="sdk-notice">請只登記你控制的 HTTPS 網站，填入登入按鈕所在的網域，不含路徑。送出後立即啟用，無須另行審核。首次綁定後如需變更，請聯絡管理員。</p>
        <button type="submit" class="button primary" :disabled="busy">申請並啟用貓罐子登入</button>
      </form>
      <p v-if="app.popupRegistration === 'disabled'">此環境尚未開放貓罐子登入。</p>
      <p v-if="app.popupRegistration === 'locked'">管理員已停用此功能。若要重新啟用，請聯絡管理員。</p>
      <template v-if="app.oauthPopupClientId">
        <dl class="application-details">
          <div><dt>登入網站來源</dt><dd><code>{{ app.oauthPopupOrigin }}</code></dd></div>
          <div><dt>SDK clientId</dt><dd><code>{{ app.oauthPopupClientId }}</code></dd></div>
        </dl>
        <button class="button secondary" @click="copyId"><Check v-if="copied" :size="16" /><Clipboard v-else :size="16" /> {{ copied ? '已複製' : '複製 clientId' }}</button>
        <p>「API 文件」的 SDK 範例已帶入這組公開 clientId。變更來源請聯絡管理員，切勿將開發者 token 放入網站程式碼。</p>
      </template>
      <p v-if="app.popupRegistration === 'locked' || app.oauthPopupClientId">管理員信箱 <a class="text-link" href="mailto:bottleneko2021@gmail.com">bottleneko2021@gmail.com</a></p>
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
