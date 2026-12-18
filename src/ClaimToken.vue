<script setup>
import { t, Message } from './i18n.js'
import { onMounted, onUnmounted, ref } from 'vue'
import { ArrowRight, Check, Clipboard, KeyRound } from '@lucide/vue'
import ApplicationNameNotice from './ApplicationNameNotice.vue'
import { copyText, request } from './client.js'
import { recoveryClaimPrefix, recoveryPath, recoveryTitle } from '../shared/token-recovery.mjs'

const fragment = location.hash.slice(1)
const recovery = fragment.startsWith(recoveryClaimPrefix)
const code = ref(recovery ? fragment.slice(recoveryClaimPrefix.length) : fragment)
const token = ref('')
const applicationName = ref('')
const errorMessage = ref('')
const busy = ref(false)
const copied = ref(false)
const tokenField = ref(null)
const validLink = /^[A-Za-z0-9_-]{43}$/.test(code.value)

async function claim() {
  if (busy.value) return
  busy.value = true
  errorMessage.value = ''
  try {
    const result = await request('/onboarding/claim', { method: 'POST', body: { code: code.value } })
    token.value = result.token
    applicationName.value = result.applicationName
    code.value = ''
    history.replaceState(history.state, '', location.pathname)
  } catch (error) { errorMessage.value = error.message }
  finally { busy.value = false }
}

async function copy() {
  try {
    await copyText(token.value)
    copied.value = true
  } catch { tokenField.value?.select() }
}

function clear() {
  token.value = ''
  applicationName.value = ''
  copied.value = false
}
onMounted(() => window.addEventListener('pagehide', clear))
onUnmounted(() => window.removeEventListener('pagehide', clear))
</script>

<template>
  <main class="public-main docs-lock">
    <section class="lock-card">
      <span class="feature-icon large" :class="{ mint: token }"><Check v-if="token" :size="24" /><KeyRound v-else :size="24" /></span>
      <h1>{{ token ? t('已領取 API token') : recovery ? t('確認換發 API token') : t('領取 API token') }}</h1>
      <p v-if="token">{{ t('請先複製 token 並存入後端的密鑰設定。離開畫面後，這組 token 不會再次顯示。') }}</p>
      <p v-else-if="validLink && code">{{ recovery ? t('成功領取新 token 時，舊 token 會立即失效。請準備好儲存新 token 並更新串接設定。') : t('此連結只能領取一次。準備好儲存 token 後再繼續。') }}</p>
      <p v-else>{{ t('請使用核准或換發通知中的一次性領取連結。') }}</p>
      <ApplicationNameNotice v-if="validLink" :name="applicationName">{{ t('請保留申請確認信。') }}</ApplicationNameNotice>
      <div v-if="token" class="stack article-actions">
        <label class="stack">API token<input ref="tokenField" :value="token" class="mono" readonly @focus="$event.target.select()" /></label>
        <div class="heading-actions">
          <button class="button primary" @click="copy"><Clipboard :size="16" /> {{ copied ? t('已複製') : t('複製 token') }}</button>
          <a class="button secondary" href="/docs">{{ t('開啟 API 文件') }} <ArrowRight :size="16" /></a>
        </div>
        <a class="text-link" href="/developer">{{ t('前往開發者管理') }} <ArrowRight :size="16" /></a>
      </div>
      <button v-else-if="validLink && code" class="button primary article-actions" :disabled="busy" @click="claim">{{ busy ? t('領取中…') : recovery ? t('確認換發並領取') : t('確認領取') }} <ArrowRight :size="16" /></button>
      <p v-if="errorMessage" class="feedback error" role="alert">{{ errorMessage }}</p>
      <p v-if="!token && (!validLink || !code || errorMessage)"><Message text="若連結已失效或 token 遺失，可以{0}。"><a class="text-link" :href="recoveryPath">{{ t(recoveryTitle) }}</a></Message></p>
    </section>
  </main>
</template>
