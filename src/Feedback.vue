<script setup>
import { locale, t, Message } from './i18n.js'
import { onMounted, onUnmounted, ref } from 'vue'
import { ArrowUpRight } from '@lucide/vue'
import { feedbackPath, feedbackRepository, feedbackTypes } from '../shared/feedback.mjs'
import { request } from './client.js'

const issueType = ref(feedbackTypes[0])
const title = ref('')
const description = ref('')
const challenge = ref('')
const widget = ref(null)
const widgetReady = ref(false)
const sending = ref(false)
const refreshing = ref(false)
const receipt = ref(null)
const message = ref('')
let submissionId = crypto.randomUUID()
let pollTimer

async function refreshReceipt(id) {
  if (refreshing.value) return
  refreshing.value = true
  try {
    receipt.value = await request(feedbackPath + '/receipts/' + id)
    message.value = ''
  } catch (error) { message.value = error.message }
  finally { refreshing.value = false }
}

function pollReceipt() {
  if (receipt.value?.status === 'queued') void refreshReceipt(receipt.value.id)
}

async function loadChallenge() {
  try {
    await import('altcha')
    await Promise.all([import('altcha/i18n/zh-tw'), import('altcha/i18n/ja')])
    widgetReady.value = true
  } catch { message.value = t('暫時無法載入人機驗證，請重新整理頁面。') }
}

async function submit() {
  if (!challenge.value || !title.value || !description.value || sending.value) return
  sending.value = true
  message.value = ''
  try {
    receipt.value = await request(feedbackPath + '/submit', {
      method: 'POST',
      body: {
        id: submissionId, type: issueType.value, title: title.value,
        description: description.value, challenge: challenge.value,
      },
    })
    history.replaceState(null, '', feedbackPath + '#' + receipt.value.id)
  } catch (error) {
    if (error.status === undefined || error.status === 409) {
      await refreshReceipt(submissionId)
      if (receipt.value) history.replaceState(null, '', feedbackPath + '#' + receipt.value.id)
    }
    if (!receipt.value) message.value = error.status === undefined ? t('連線中斷，請確認網路後再試。') : error.message
  } finally {
    challenge.value = ''
    widget.value?.reset()
    sending.value = false
  }
}

function writeAnother() {
  submissionId = crypto.randomUUID()
  receipt.value = null
  issueType.value = feedbackTypes[0]
  title.value = ''
  description.value = ''
  message.value = ''
  history.replaceState(null, '', feedbackPath)
}

onMounted(() => {
  const id = location.hash.slice(1)
  if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) void refreshReceipt(id)
  void loadChallenge()
  pollTimer = setInterval(pollReceipt, 15_000)
})
onUnmounted(() => clearInterval(pollTimer))
</script>

<template>
  <main class="public-main changelog">
    <header class="changelog-heading">
      <div>
        <h1>{{ t('寫回饋') }}</h1>
        <p>{{ t('回報 API 或文件問題，或提出功能建議。') }}</p>
      </div>
      <a class="button secondary" :href="feedbackRepository + '/issues'" target="_blank" rel="noopener noreferrer">{{ t('查看 GitHub Issues') }} <ArrowUpRight :size="16" /></a>
    </header>
    <section v-if="receipt" class="surface article stack">
      <h2>{{ receipt.status === 'published' ? t('GitHub Issue 已建立') : t('已收到回饋') }}</h2>
      <p><Message text="回饋編號 {0}"><code>{{ receipt.id }}</code></Message></p>
      <p v-if="receipt.status === 'queued'" role="status">{{ t('回饋已儲存。GitHub Issue 建立後，會在這裡顯示連結。') }}</p>
      <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
      <div class="heading-actions">
        <a v-if="receipt.issueUrl" class="button primary" :href="receipt.issueUrl" target="_blank" rel="noopener noreferrer">{{ t('查看 Issue') }} <ArrowUpRight :size="16" /></a>
        <button v-else class="button secondary" :disabled="refreshing" @click="pollReceipt">{{ t('查詢狀態') }}</button>
        <button class="button secondary" :disabled="refreshing" @click="writeAnother">{{ t('再寫一筆') }}</button>
      </div>
    </section>
    <form v-else class="surface article stack feedback-form" @submit.prevent="submit">
      <p id="feedback-public">{{ t('BottleNeko 會保存回饋並公開發佈到 GitHub。請勿填入 token、密碼或個人資料。') }}</p>
      <div class="editor-grid">
        <label class="wide">{{ t('類型') }}
          <select v-model="issueType" :disabled="sending">
            <option v-for="type in feedbackTypes" :key="type" :value="type">{{ t(type) }}</option>
          </select>
        </label>
        <label class="wide">{{ t('標題') }}<input v-model.trim="title" :readonly="sending" maxlength="100" required /></label>
        <label class="wide">{{ t('回饋內容') }}
          <textarea v-model.trim="description" :readonly="sending" maxlength="2400" rows="6" aria-describedby="feedback-public" :placeholder="t('如為問題回報，可附上端點、重現步驟、預期結果與實際結果。')" required />
        </label>
      </div>
      <altcha-widget v-if="widgetReady" ref="widget" challenge="/feedback/challenge" :language="locale === 'zh-Hant' ? 'zh-tw' : locale" auto="off"
        @statechange="challenge = $event.detail.state === 'verified' ? $event.detail.payload : ''" @expired="challenge = ''" />
      <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
      <div class="heading-actions">
        <button class="button primary" :disabled="!title || !description || !challenge || sending">{{ sending ? t('送出中…') : t('送出回饋') }}</button>
      </div>
    </form>
  </main>
</template>
