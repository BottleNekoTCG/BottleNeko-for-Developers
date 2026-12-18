<script setup>
import { t } from './i18n.js'
import { ref, shallowRef, watch } from 'vue'
import { ArrowRight } from '@lucide/vue'
import googleIcon from './assets/google-sign-in.svg'
import appleIcon from './assets/apple-sign-in.svg'

const props = defineProps({
  config: { type: Object, required: true },
  authorize: { type: Function, required: true },
})
const email = ref('')
const password = ref('')
const busy = ref(false)
const errorMessage = ref('')
const signIn = shallowRef(null)

watch(() => props.config, async (config) => {
  if (config.kind !== 'firebase') return
  try {
    const { createFirebaseSignIn } = await import('./firebase-sign-in.js')
    signIn.value = createFirebaseSignIn(config.firebase)
  } catch { errorMessage.value = t('目前無法載入 BottleNeko 登入服務，請重新整理後再試。') }
}, { immediate: true })

function messageFor(error) {
  if (error.status) return error.retryAfter ? error.message + ' ' + t('請在 {0} 秒後再試。', error.retryAfter) : error.message
  if (error.code === 'auth/popup-blocked') return t('瀏覽器封鎖了登入視窗，請允許彈出式視窗後再試。')
  if (error.code === 'auth/popup-closed-by-user' || error.code === 'auth/cancelled-popup-request') return t('登入視窗已關閉。')
  if (error.code === 'auth/account-exists-with-different-credential') return t('請使用已綁定到 BottleNeko 帳號的登入方式。')
  if (error.code === 'auth/network-request-failed') return t('無法連線到 BottleNeko 登入服務，請稍後再試。')
  return t('無法驗證 BottleNeko 帳號，請確認登入資料後再試。')
}

async function authenticate(provider = 'password') {
  if (busy.value || (props.config.kind === 'firebase' && !signIn.value)) return
  const input = password.value
  password.value = ''
  busy.value = true
  errorMessage.value = ''
  try {
    const proof = props.config.kind === 'test' ? { password: input }
      : { idToken: await signIn.value({ provider, email: email.value.trim(), password: input }) }
    await props.authorize(proof)
  } catch (error) {
    errorMessage.value = messageFor(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="admin-auth stack">
    <div v-if="config.kind === 'firebase'" class="admin-providers">
      <button class="button secondary" type="button" :disabled="busy || !signIn" @click="authenticate('google')"><img :src="googleIcon" alt="" width="18" height="18" /> {{ t('使用 Google 登入') }}</button>
      <button class="button secondary" type="button" :disabled="busy || !signIn" @click="authenticate('apple')"><img :src="appleIcon" alt="" width="18" height="18" /> {{ t('使用 Apple 登入') }}</button>
    </div>
    <form class="stack" @submit.prevent="authenticate()">
      <label v-if="config.kind === 'firebase'">{{ t('BottleNeko 電子郵件') }}
        <input v-model="email" type="email" autocomplete="username" required maxlength="254" />
      </label>
      <label>{{ config.kind === 'firebase' ? t('BottleNeko 密碼') : t('管理員密碼') }}
        <input v-model="password" type="password" autocomplete="current-password" required maxlength="256" />
      </label>
      <p v-if="errorMessage" class="feedback error" role="alert">{{ errorMessage }}</p>
      <div class="admin-auth-submit">
        <button class="button primary" :disabled="busy || (config.kind === 'firebase' && !signIn)">
          {{ busy ? t('驗證中…') : t('登入管理台') }}
          <ArrowRight :size="18" />
        </button>
      </div>
    </form>
  </div>
</template>
