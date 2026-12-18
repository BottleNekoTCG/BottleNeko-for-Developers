<script setup>
import { locale, t } from './i18n.js'
import { nextTick, onMounted, ref, watch } from 'vue'
import { request } from './client.js'

const props = defineProps({
  formId: { type: String, required: true },
  invitation: String,
  purpose: String,
  busy: Boolean,
  emailLabel: { type: String, default: '聯絡信箱（必填）' },
})
const email = defineModel('email', { type: String, required: true })
const proof = defineModel('proof', { type: Object })
const sending = defineModel('sending', { type: Boolean, default: false })
const available = ref(null)
const widgetReady = ref(false)
const widget = ref(null)
const emailInput = ref(null)
const codeInput = ref(null)
const challenge = ref('')
const verificationId = ref('')
const verificationCode = ref('')
const message = ref('')

async function sendVerification() {
  if (sending.value || !challenge.value || !emailInput.value?.reportValidity()) return
  sending.value = true
  message.value = ''
  try {
    const result = await request('/onboarding/verification', {
      method: 'POST', invitation: props.invitation,
      body: { email: email.value.trim(), challenge: challenge.value, purpose: props.purpose },
    })
    verificationId.value = result.verificationId
    verificationCode.value = ''
    await nextTick()
    codeInput.value?.focus()
  } catch (error) {
    message.value = error.retryAfter ? error.message + ' ' + t('請在 {0} 秒後再試。', error.retryAfter) : error.message
  } finally {
    sending.value = false
    challenge.value = ''
    widget.value?.reset()
  }
}

watch(email, () => {
  verificationId.value = ''
  verificationCode.value = ''
  message.value = ''
})
watch([verificationId, verificationCode], ([id, code]) => {
  proof.value = id && /^\d{6}$/.test(code) ? { verificationId: id, verificationCode: code } : null
})
onMounted(async () => {
  try {
    const result = await request('/onboarding/verification')
    available.value = result.available
    if (!available.value) return
    await import('altcha')
    await Promise.all([import('altcha/i18n/zh-tw'), import('altcha/i18n/ja')])
    widgetReady.value = true
  } catch { message.value = t('暫時無法載入信箱驗證，請重新整理後再試。') }
})
</script>

<template>
  <section class="application-email">
    <h2>{{ t('聯絡信箱驗證') }}</h2>
    <label class="stack">{{ t(emailLabel) }}<input ref="emailInput" v-model="email" :readonly="sending || busy" type="email" autocomplete="email" maxlength="160" required /></label>
    <template v-if="available">
      <altcha-widget v-if="widgetReady" ref="widget" challenge="/onboarding/challenge" :language="locale === 'zh-Hant' ? 'zh-tw' : locale" auto="off" @statechange="challenge = $event.detail.state === 'verified' ? $event.detail.payload : ''" @expired="challenge = ''" />
      <button class="button secondary" type="button" :disabled="!challenge || sending || busy" @click="sendVerification">{{ sending ? t('寄送中…') : verificationId ? t('重新寄送驗證碼') : t('寄出驗證碼') }}</button>
    </template>
    <p v-else-if="available === false">{{ t('驗證信目前無法寄送，請稍後再試。') }}</p>
    <div v-if="verificationId" class="stack">
      <p role="status">{{ t('已寄出驗證信，請查閱收件匣或垃圾郵件。驗證碼 10 分鐘內有效。') }}</p>
      <label class="stack">{{ t('Email 驗證碼') }}<input ref="codeInput" v-model.trim="verificationCode" :form="formId" :readonly="busy" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required /></label>
    </div>
    <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
  </section>
</template>
