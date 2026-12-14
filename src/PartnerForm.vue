<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { ArrowRight, ClipboardList, FileCheck2, LockKeyhole, ShieldCheck } from '@lucide/vue'
import { dateTime, request } from './client.js'
import { legalVersion } from '../shared/legal.mjs'

const invite = /^#bn_inv_(?:live|test)_[A-Za-z0-9_-]{43}$/.test(location.hash) ? location.hash.slice(1) : ''
const access = ref(null)
const loading = ref(Boolean(invite))
const busy = ref(false)
const message = ref('')
const mailAvailable = ref(null)
const widgetReady = ref(false)
const widget = ref(null)
const emailInput = ref(null)
const codeInput = ref(null)
const challenge = ref('')
const verificationId = ref('')
const verificationCode = ref('')
const sending = ref(false)
const verificationError = ref('')
const accepted = ref(false)
const legalPath = '/legal/' + legalVersion + '/'
const form = reactive({
  partner: '', contact_name: '', contact_email: '', service: '', website: '', purpose: '', daily_estimate: '',
  commercial: false, commercial_details: '',
})

const completed = computed(() => ({
  pending: { title: '申請已送出', detail: '收件確認與申請摘要會寄到你填寫的聯絡信箱。審核通過後，會另寄 token 領取連結。' },
  approved: { title: '申請已核准', detail: '請查閱你的聯絡信箱，或聯絡 BottleNeko 管理員。' },
  rejected: { title: '申請已處理', detail: '如需進一步確認，請聯絡提供邀請的 BottleNeko 管理員。' },
  withdrawn: { title: '申請已撤回', detail: '若重新需要 API 存取權限，請填寫公開申請表。' },
})[access.value?.status])

async function load() {
  message.value = ''
  if (!invite) return
  try {
    access.value = await request('/onboarding/application', { invitation: invite })
    form.partner = access.value.invited_partner
  } catch (error) { message.value = error.message }
  finally { loading.value = false }
}

async function submit() {
  if (!accepted.value || !verificationId.value || !/^\d{6}$/.test(verificationCode.value)) return
  busy.value = true
  message.value = ''
  try {
    const { status } = await request('/onboarding/application', {
      method: 'POST',
      invitation: invite,
      body: {
        verificationId: verificationId.value,
        verificationCode: verificationCode.value,
        legalVersion,
        application: {
          ...form,
          website: form.website.trim(),
          daily_estimate: form.daily_estimate === '' ? null : form.daily_estimate,
          commercial_details: form.commercial ? form.commercial_details : undefined,
        },
      },
    })
    access.value = { ...access.value, status }
  } catch (error) {
    if (invite && error.status === 409 && error.code !== 'LEGAL_VERSION_MISMATCH') await load()
    else message.value = error.retryAfter ? `${error.message} 請在 ${error.retryAfter} 秒後再試。` : error.message
  } finally { busy.value = false }
}

async function sendVerification() {
  if (sending.value || !challenge.value || !emailInput.value?.reportValidity()) return
  sending.value = true
  verificationError.value = ''
  try {
    const result = await request('/onboarding/verification', {
      method: 'POST', invitation: invite, body: { email: form.contact_email.trim(), challenge: challenge.value },
    })
    verificationId.value = result.verificationId
    verificationCode.value = ''
    await nextTick()
    codeInput.value?.focus()
  } catch (error) {
    verificationError.value = error.retryAfter ? `${error.message} 請在 ${error.retryAfter} 秒後再試。` : error.message
  } finally {
    sending.value = false
    challenge.value = ''
    widget.value?.reset()
  }
}

watch(() => form.contact_email, () => {
  verificationId.value = ''
  verificationCode.value = ''
  verificationError.value = ''
})

onMounted(async () => {
  await load()
  if (completed.value || (invite && !access.value)) return
  try {
    const { available } = await request('/onboarding/verification')
    mailAvailable.value = available
    if (!available) return
    await import('altcha')
    await import('altcha/i18n/zh-tw')
    widgetReady.value = true
  } catch { verificationError.value = '暫時無法載入申請驗證，請重新整理後再試。' }
})
</script>

<template>
  <main class="public-main partner-page">
    <div v-if="loading" class="lock-card" role="status"><h1>正在確認邀請</h1></div>
    <div v-else-if="invite && !access" class="lock-card">
      <span class="feature-icon large"><LockKeyhole :size="25" /></span>
      <h1>開發者申請</h1>
      <p>{{ message }}</p>
      <a class="completion-link text-link" href="/apply">開啟公開申請表 <ArrowRight :size="16" /></a>
    </div>
    <div v-else-if="completed" class="lock-card" role="status">
      <span class="feature-icon large mint"><FileCheck2 :size="27" /></span>
      <h1>{{ completed.title }}</h1>
      <p>{{ completed.detail }}</p>
      <a class="completion-link text-link" href="/">返回 BottleNeko 開發者平台 <ArrowRight :size="16" /></a>
    </div>
    <div v-else class="partner-layout">
      <aside class="partner-intro">
        <span class="feature-icon large"><ClipboardList :size="25" /></span>
        <h1>開發者申請</h1>
        <p>提供你的聯絡資料、應用與預計用途，供 BottleNeko 審核 API 存取權限。</p>
        <div class="partner-note"><ShieldCheck :size="18" /><span v-if="invite">這份邀請可提交一次，有效至 {{ dateTime(access.expires_at) }}（台灣時間）。</span><span v-else>申請由管理員人工審核。核准後，領取連結會從 bottleneko2021@gmail.com 寄到你的聯絡信箱。</span></div>
      </aside>
      <div class="surface partner-form">
        <section class="application-legal" aria-labelledby="collection-notice">
          <h2 id="collection-notice">個人資料蒐集告知</h2>
          <p>貓罐子會使用你的聯絡資料、應用資訊與預計用途，驗證信箱、審核申請、寄送通知及管理 API 授權。請填寫必填資料並完成信箱驗證，以便提交申請。</p>
          <p>待審資料自申請日起保留 90 天。駁回或撤回自結案日起保留 90 天。已核准的資料自串接結束日起保留 1 年。</p>
          <p><a class="text-link" :href="legalPath + 'privacy'" target="_blank" rel="noopener noreferrer">查看完整個資告知及隱私權政策（另開分頁）</a></p>
        </section>
        <section class="application-email">
          <h2>聯絡信箱驗證</h2>
          <label class="stack">聯絡信箱（必填）<input ref="emailInput" v-model="form.contact_email" :readonly="sending || busy" type="email" autocomplete="email" maxlength="160" required /></label>
          <template v-if="mailAvailable">
            <altcha-widget v-if="widgetReady" ref="widget" challenge="/onboarding/challenge" language="zh-tw" auto="off" @statechange="challenge = $event.detail.state === 'verified' ? $event.detail.payload : ''" @expired="challenge = ''" />
            <button class="button secondary" type="button" :disabled="!challenge || sending || busy" @click="sendVerification">{{ sending ? '寄送中…' : verificationId ? '重新寄送驗證碼' : '寄出驗證碼' }}</button>
          </template>
          <p v-else-if="mailAvailable === false">申請驗證信目前無法寄送，請稍後再試。</p>
          <div v-if="verificationId" class="stack">
            <p role="status">已寄出驗證信，請查閱收件匣或垃圾郵件。驗證碼 10 分鐘內有效。</p>
            <label class="stack">Email 驗證碼<input ref="codeInput" v-model.trim="verificationCode" form="developer-application" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required /></label>
          </div>
          <p v-if="verificationError" class="feedback error" role="alert">{{ verificationError }}</p>
        </section>
        <form id="developer-application" @submit.prevent="submit">
          <section>
            <h2>開發者資料</h2>
            <div class="editor-grid">
              <label class="wide">開發者或組織<input v-model="form.partner" autocomplete="organization" maxlength="120" required /></label>
              <label>聯絡人<input v-model="form.contact_name" autocomplete="name" maxlength="80" required /></label>
            </div>
          </section>
          <section>
            <h2>串接資訊</h2>
            <div class="editor-grid">
              <label>應用名稱<input v-model="form.service" placeholder="例如 店面牌組匯入" maxlength="80" required /></label>
              <label>應用網址 <small>選填</small><input v-model="form.website" type="url" placeholder="https://…" maxlength="250" /></label>
              <label class="wide">預計用途<textarea v-model="form.purpose" placeholder="說明使用者會在哪個步驟使用 API，以及取得的資料將如何使用。" maxlength="500" rows="4" required /></label>
              <label>預估每日查詢量 <small>選填</small><input v-model.number="form.daily_estimate" type="number" min="1" max="1000000" placeholder="例如 100" /></label>
              <label class="wide policy-checkbox"><input v-model="form.commercial" type="checkbox" /> <span>申請商用授權</span></label>
              <label v-if="form.commercial" class="wide">
                商用與資料使用說明
                <small>請說明商業模式、使用者會在哪個步驟使用 API，以及資料是否會對外展示、保存或交給第三方。若會保存，請填寫期限。</small>
                <textarea v-model.trim="form.commercial_details" maxlength="1000" rows="4" required />
              </label>
            </div>
            <p>商店商品比對、導購、收費服務等商業用途須申請。貓罐子逐案書面核准後，可在核准的應用及用途內使用目前公開牌組 API 的全部格式。</p>
          </section>
          <section class="application-legal">
            <h2>確認適用條款</h2>
            <ul>
              <li><a class="text-link" :href="legalPath + 'terms'" target="_blank" rel="noopener noreferrer">服務條款（另開分頁）</a></li>
              <li><a class="text-link" :href="legalPath + 'api-usage'" target="_blank" rel="noopener noreferrer">API 使用規範（另開分頁）</a></li>
              <li><a class="text-link" :href="legalPath + 'privacy'" target="_blank" rel="noopener noreferrer">隱私權政策與個資蒐集告知（另開分頁）</a></li>
            </ul>
            <label class="policy-checkbox"><input v-model="accepted" type="checkbox" required /> <span>我同意服務條款及 API 使用規範，並已閱讀隱私權政策與個資蒐集告知。</span></label>
          </section>
          <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
          <footer><button class="button primary" :disabled="busy || sending || !accepted || !verificationId || !/^\d{6}$/.test(verificationCode)">{{ busy ? '送出中…' : '驗證並提交申請' }} <ArrowRight :size="16" /></button></footer>
        </form>
      </div>
    </div>
  </main>
</template>
