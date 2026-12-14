<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { ArrowRight, Check, Clipboard, KeyRound } from '@lucide/vue'
import { copyText, request } from './client.js'

const code = ref(location.hash.slice(1))
const token = ref('')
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
  copied.value = false
}
onMounted(() => window.addEventListener('pagehide', clear))
onUnmounted(() => window.removeEventListener('pagehide', clear))
</script>

<template>
  <main class="public-main docs-lock">
    <section class="lock-card">
      <span class="feature-icon large" :class="{ mint: token }"><Check v-if="token" :size="24" /><KeyRound v-else :size="24" /></span>
      <h1>{{ token ? '已領取 API token' : '領取 API token' }}</h1>
      <p v-if="token">請先複製 token 並存入後端的密鑰設定。離開畫面後，這組 token 不會再次顯示。</p>
      <p v-else-if="validLink && code">此連結只能領取一次。準備好儲存 token 後再繼續。</p>
      <p v-else>請使用核准通知信中的領取連結，或聯絡 BottleNeko 管理員。</p>
      <div v-if="token" class="stack article-actions">
        <label class="stack">API token<input ref="tokenField" :value="token" class="mono" readonly @focus="$event.target.select()" /></label>
        <div class="heading-actions">
          <button class="button primary" @click="copy"><Clipboard :size="16" /> {{ copied ? '已複製' : '複製 token' }}</button>
          <a class="button secondary" href="/docs">開啟 API 文件 <ArrowRight :size="16" /></a>
        </div>
      </div>
      <button v-else-if="validLink && code" class="button primary article-actions" :disabled="busy" @click="claim">{{ busy ? '領取中…' : '確認領取' }} <ArrowRight :size="16" /></button>
      <p v-if="errorMessage" class="feedback error" role="alert">{{ errorMessage }}</p>
    </section>
  </main>
</template>
