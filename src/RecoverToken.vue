<script setup>
import { ref } from 'vue'
import { ArrowRight, Check, KeyRound } from '@lucide/vue'
import EmailVerification from './EmailVerification.vue'
import { request, tokenSupport } from './client.js'
import { recoveryTitle } from '../shared/token-recovery.mjs'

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
    message.value = error.retryAfter ? `${error.message} 請在 ${error.retryAfter} 秒後再試。` : error.message
  } finally { busy.value = false }
}
</script>

<template>
  <main class="public-main partner-page">
    <div v-if="received" class="lock-card" role="status">
      <span class="feature-icon large mint"><Check :size="25" /></span>
      <h1>請查看原聯絡信箱</h1>
      <p>若資料符合仍有效的授權，平台會寄出一次性領取連結。若你已提交過補發，請使用最新的領取信，也可以查看垃圾郵件。</p>
      <a class="completion-link text-link" href="/">返回首頁 <ArrowRight :size="16" /></a>
    </div>
    <div v-else class="partner-layout">
      <aside class="partner-intro">
        <span class="feature-icon large"><KeyRound :size="25" /></span>
        <h1>{{ recoveryTitle }}</h1>
        <p>驗證原聯絡信箱並填寫原申請的應用名稱，平台會寄出一次性領取連結。成功領取新 token 時，舊 token 會立即失效。</p>
        <p>若已無法使用原聯絡信箱，請<a class="text-link" :href="tokenSupport">聯絡管理員</a>。</p>
      </aside>
      <div class="surface partner-form">
        <EmailVerification v-model:email="email" v-model:proof="proof" v-model:sending="sending" form-id="token-recovery" purpose="recovery" :busy="busy" email-label="原聯絡信箱" />
        <form id="token-recovery" @submit.prevent="submit">
          <label class="stack">原申請的應用名稱<input v-model.trim="service" maxlength="80" required :readonly="busy" /></label>
          <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
          <footer><button class="button primary" :disabled="busy || sending || !proof || !service">{{ busy ? '送出中…' : '送出補發請求' }} <ArrowRight :size="16" /></button></footer>
        </form>
      </div>
    </div>
  </main>
</template>
