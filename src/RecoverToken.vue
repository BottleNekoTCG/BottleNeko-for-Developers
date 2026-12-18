<script setup>
import { t, Message } from './i18n.js'
import { ref } from 'vue'
import { ArrowRight, Check, KeyRound } from '@lucide/vue'
import EmailVerification from './EmailVerification.vue'
import { request } from './client.js'
import { receiptSubject, recoveryTitle } from '../shared/token-recovery.mjs'

const email = ref('')
const service = ref('')
const proof = ref(null)
const sending = ref(false)
const busy = ref(false)
const received = ref(false)
const message = ref('')

async function submit() {
  if (busy.value || sending.value || !proof.value || !service.value) return
  busy.value = true
  message.value = ''
  try {
    await request('/onboarding/recovery', {
      method: 'POST', body: { email: email.value, service: service.value, ...proof.value },
    })
    received.value = true
  } catch (error) {
    message.value = error.retryAfter ? error.message + ' ' + t('請在 {0} 秒後再試。', error.retryAfter) : error.message
  } finally { busy.value = false }
}
</script>

<template>
  <main class="public-main partner-page">
    <div v-if="received" class="lock-card" role="status">
      <span class="feature-icon large mint"><Check :size="25" /></span>
      <h1>{{ t('請查看原聯絡信箱') }}</h1>
      <p>{{ t('若資料符合仍有效的授權，平台會寄出一次性領取連結。若你已提交過補發，請使用最新的領取信，也可以查看垃圾郵件。') }}</p>
      <p><Message text="若沒有收到，請核對原聯絡信箱和「{0}」信中的應用名稱。">{{ receiptSubject }}</Message></p>
      <a class="completion-link text-link" href="/">{{ t('返回首頁') }} <ArrowRight :size="16" /></a>
    </div>
    <div v-else class="partner-layout">
      <aside class="partner-intro">
        <span class="feature-icon large"><KeyRound :size="25" /></span>
        <h1>{{ t(recoveryTitle) }}</h1>
        <p>{{ t('驗證原聯絡信箱並填寫應用名稱後，你會收到一次性領取連結。領取新 token 時，舊 token 才會失效。') }}</p>
        <p><Message text="原信箱無法使用、找不到申請信，或 token 由管理員直接發放？請透過 Facebook {0}。"><a class="text-link" href="https://www.facebook.com/BottleNeko" target="_blank" rel="noopener noreferrer">{{ t('聯絡管理員') }}</a></Message></p>
      </aside>
      <div class="surface partner-form">
        <EmailVerification v-model:email="email" v-model:proof="proof" v-model:sending="sending" form-id="token-recovery" purpose="recovery" :busy="busy" :email-label="t('原聯絡信箱')" />
        <form id="token-recovery" @submit.prevent="submit">
          <label class="stack">{{ t('原申請的應用名稱') }}<input v-model.trim="service" aria-describedby="recovery-name-help" maxlength="80" required :readonly="busy" /></label>
          <p id="recovery-name-help" class="name-help"><Message text="{0}搜尋「{1}」，以信中的應用名稱為準。請勿貼上 token。"><strong>{{ t('忘記應用名稱？') }}</strong>{{ receiptSubject }}</Message></p>
          <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
          <footer><button class="button primary" :disabled="busy || sending || !proof || !service">{{ busy ? t('送出中…') : t('送出補發請求') }} <ArrowRight :size="16" /></button></footer>
        </form>
      </div>
    </div>
  </main>
</template>
