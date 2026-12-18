<script setup>
import { t, Message } from './i18n.js'
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { KeyRound, X } from '@lucide/vue'

const props = defineProps({ token: Object, application: Object, save: Function })
const emit = defineEmits(['close'])
const dialog = ref(null)
const busy = ref(false)
const message = ref('')
const token = props.token
const submission = props.application?.submission
const applicationName = submission?.service ?? token?.application_name
const needsCommercialApproval = Boolean(submission?.commercial)

function localDate(timestamp) {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

const form = reactive({
  label: token?.label ?? submission?.service ?? '',
  partner: token?.partner ?? submission?.partner ?? '',
  contact: token?.contact ?? submission?.contact_email ?? '',
  purpose: token?.purpose ?? submission?.purpose ?? '',
  minute_limit: token?.minute_limit ?? 30,
  day_limit: token?.day_limit ?? submission?.daily_estimate ?? 1000,
  oauth_popup_origin: token?.oauth_popup_origin ?? '',
  oauth_redirect_uri: token?.oauth_redirect_uri ?? '',
  expiry: localDate(token?.expires_at),
})
const websiteChanged = computed(() => token && form.oauth_popup_origin.trim() !== (token.oauth_popup_origin ?? ''))
const loginChanged = computed(() => token && (websiteChanged.value || form.oauth_redirect_uri.trim() !== (token.oauth_redirect_uri ?? '')))

function validOrigin(origin) {
  try {
    const url = new URL(origin)
    return url.protocol === 'https:' && url.origin === origin && !url.hostname.includes('*')
  } catch { return false }
}

onMounted(async () => {
  await nextTick()
  dialog.value.showModal()
})

async function submit() {
  busy.value = true
  message.value = ''
  try {
    const { expiry, oauth_popup_origin, ...details } = form
    const origin = oauth_popup_origin.trim()
    if (origin && !validOrigin(origin)) {
      message.value = t('請填入完整的 HTTPS 網站來源，例如 https://shop.example.com，請勿加上路徑或結尾斜線。')
      return
    }
    await props.save({
      ...details,
      ...(!submission && { oauth_popup_origin: origin || null }),
      oauth_redirect_uri: details.oauth_redirect_uri.trim() || null,
      expires_at: expiry ? new Date(expiry).getTime() : null,
    })
    emit('close')
  } catch (error) { message.value = error.message }
  finally { busy.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="modal token-editor" aria-labelledby="token-editor-title" @cancel.prevent="!busy && emit('close')">
    <form @submit.prevent="submit">
      <div class="token-editor-body">
        <header class="modal-header"><span class="feature-icon"><KeyRound :size="20" /></span><button class="icon-button" type="button" :aria-label="t('關閉表單')" :disabled="busy" @click="emit('close')"><X :size="21" /></button></header>
        <h2 id="token-editor-title">{{ submission ? t('核准並建立 token') : token ? t('編輯 token 設定') : t('建立 token') }}</h2>
        <p v-if="submission">{{ t('已帶入申請資料。確認核准用途與配額後，即可發放 token。') }}</p>
        <p v-else>{{ token ? t('可調整用量上限及到期時間。') : t('發放 token 後即可使用最新版 API 與文件。') }}</p>
        <p v-if="submission"><Message text="核准通知會寄到申請人填寫的 {0}。">{{ submission.contact_email }}</Message></p>
        <div class="editor-grid">
          <label v-if="applicationName" class="wide">{{ t('應用名稱') }}<input :value="applicationName" readonly aria-describedby="name-locked" /></label>
          <p v-if="applicationName" id="name-locked" class="wide name-help">{{ t('由開發者申請時設定，換發 token 會核對此名稱，無法更改。') }}<template v-if="form.label !== applicationName">{{ t('原 Token 名稱「') }}{{ form.label }}{{ t('」維持不變。') }}</template></p>
          <label v-else>{{ t('Token 名稱') }}<input v-model="form.label" :placeholder="t('例如 牌組匯入')" maxlength="80" required /></label>
          <label>{{ t('開發者') }}<input v-model="form.partner" :placeholder="t('開發者或組織名稱')" maxlength="120" required /></label>
          <label class="wide">{{ t('聯絡方式') }} <small>{{ t('選填') }}</small><input v-model="form.contact" :placeholder="t('電子郵件或聯絡人')" maxlength="160" /></label>
          <label class="wide">{{ t('核准用途') }} <small>{{ needsCommercialApproval ? t('商用必填') : t('選填') }}</small><textarea v-model="form.purpose" :readonly="Boolean(token?.commercial)" :required="needsCommercialApproval" maxlength="500" rows="2" :placeholder="t('例如 店內商品比對，試行用途')" /></label>
          <div v-if="needsCommercialApproval" class="wide application-details"><strong>{{ t('申請人填寫的商用與資料使用說明') }}</strong><p class="multiline">{{ submission.commercial_details }}</p></div>
          <small v-if="needsCommercialApproval && !application.legal_version" class="wide">{{ t('請先結案並請申請人重新填寫及同意條款。') }}</small>
          <small v-else-if="needsCommercialApproval" class="wide">{{ t('這筆申請包含商業用途。核准信會列明應用、用途、配額與期限。請在核准用途中註明核准的保存條件。') }}</small>
          <label>{{ t('每分鐘上限') }}<input v-model.number="form.minute_limit" type="number" min="1" max="10000" required /></label>
          <label>{{ t('每日上限') }}<input v-model.number="form.day_limit" type="number" min="1" max="1000000" required /></label>
          <label class="wide">{{ t('到期時間') }} <small>{{ t('選填，使用瀏覽器當地時間') }}</small><input v-model="form.expiry" type="datetime-local" /></label>
          <label v-if="!submission" class="wide">{{ t('貓罐子登入網站來源（瀏覽器 SDK）') }} <small>{{ t('選填。請先確認網站及用途。開通後，使用者可授權此網站唯讀取用自己的牌組列表，包含私人牌組。') }}</small>
            <input v-model="form.oauth_popup_origin" type="url" placeholder="https://shop.example.com" maxlength="500" autocapitalize="none" spellcheck="false" />
          </label>
          <p v-if="token?.oauth_popup_origin && !websiteChanged" class="wide">SDK clientId <code>{{ token.oauth_popup_client_id }}</code></p>
          <small v-if="token?.oauth_popup_origin" class="wide">{{ t('清空網站來源並儲存會停用 SDK。開發者將無法自行重新登記，須由管理員恢復。') }}</small>
          <label class="wide">{{ t('貓罐子登入回呼網址（後端 OIDC）') }} <small>{{ t('選填。僅供後端驗證身分。') }}</small>
            <input v-model="form.oauth_redirect_uri" type="url" placeholder="https://app.example.com/bottleneko/callback" maxlength="500" />
          </label>
          <p v-if="token?.oauth_redirect_uri" class="wide">OIDC client_id <code>{{ token.oauth_client_id }}</code></p>
          <small v-if="loginChanged && (token.oauth_popup_origin || token.oauth_redirect_uri)" class="wide">
            {{ t('儲存後，這個應用的現有登入授權將失效，使用者須重新授權。') }}
            <template v-if="websiteChanged && form.oauth_popup_origin.trim()">{{ t('請通知開發者重新開啟文件，改用新的 SDK clientId。') }}</template>
          </small>
        </div>
        <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
      </div>
      <footer class="modal-actions"><button class="button secondary" type="button" :disabled="busy" @click="emit('close')">{{ t('取消') }}</button><button class="button primary" type="submit" :disabled="busy || (needsCommercialApproval && !application.legal_version)">{{ busy ? t('儲存中…') : submission ? t('確認核准並發放') : token ? t('儲存變更') : t('建立 token') }}</button></footer>
    </form>
  </dialog>
</template>
