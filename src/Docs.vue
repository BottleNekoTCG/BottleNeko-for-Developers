<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowLeft, ArrowRight, BookOpen, ChevronRight, Download, Eye, EyeOff, KeyRound, LockKeyhole, RefreshCcw, ShieldCheck } from '@lucide/vue'
import { dateTime, number, request } from './client.js'
import ApiOperation from './ApiOperation.vue'
import { changelogPath } from '../shared/api-changelog.mjs'

const input = ref('')
const bearer = ref('')
const visible = ref(false)
const busy = ref(false)
const downloading = ref(false)
const unlocked = ref(null)
const message = ref('')
const actionError = ref('')
const usage = ref(null)
const loadingUsage = ref(false)
const deckOperations = computed(() => unlocked.value?.operations.filter(({ charged }) => charged) ?? [])
const usageOperation = computed(() => unlocked.value?.operations.find(({ id }) => id === 'getTokenUsage'))

async function unlock() {
  busy.value = true
  message.value = ''
  try {
    unlocked.value = await request('/v1/docs', { token: input.value.trim() })
    bearer.value = input.value.trim()
    input.value = ''
    visible.value = false
    await refreshUsage()
  } catch (error) { message.value = error.message }
  finally { busy.value = false }
}

function lock() {
  unlocked.value = null
  bearer.value = ''
  actionError.value = ''
  usage.value = null
}

function accessFailure(error) {
  if ([401, 403].includes(error.status)) {
    lock()
    message.value = error.message
  } else actionError.value = error.retryAfter ? `${error.message} 請在 ${error.retryAfter} 秒後再試。` : error.message
}

async function refreshUsage() {
  const token = bearer.value
  if (!token || loadingUsage.value) return
  loadingUsage.value = true
  try {
    const snapshot = await request('/v1/token/usage', { token })
    if (bearer.value === token) usage.value = snapshot
  } catch (error) {
    if (bearer.value === token) accessFailure(error)
  } finally { loadingUsage.value = false }
}

async function download(markdown = false) {
  downloading.value = true
  actionError.value = ''
  try {
    const token = bearer.value
    const downloaded = await request(markdown ? '/v1/docs/guide.md' : '/v1/docs/openapi.json', { token, markdown })
    if (bearer.value !== token) return
    if (!unlocked.value) return
    const contents = markdown ? downloaded : JSON.stringify(downloaded, null, 2)
    const url = URL.createObjectURL(new Blob([contents], { type: markdown ? 'text/markdown;charset=utf-8' : 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = markdown ? 'bottleneko-guide.md' : 'bottleneko-openapi.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (error) { accessFailure(error) }
  finally { downloading.value = false }
}

onMounted(() => window.addEventListener('pagehide', lock))
onUnmounted(() => window.removeEventListener('pagehide', lock))
</script>

<template>
  <main v-if="!unlocked" class="public-main docs-lock">
    <a class="back-link" href="/"><ArrowLeft :size="15" /> 首頁</a>
    <div class="lock-card">
      <span class="feature-icon large"><LockKeyhole :size="26" /></span>
      <h1>開啟 API 文件</h1>
      <p>輸入 BottleNeko 提供的 token，即可查閱最新版 API、用量限制與串接範例。</p>
      <p>查詢牌組、查詢多組牌組皆支援 JSON、卡片 TXT 與精簡卡片清單。</p>
      <form class="stack" @submit.prevent="unlock">
        <label for="docs-token">開發者 token</label>
        <div class="field-with-icon">
          <KeyRound :size="19" />
          <input id="docs-token" v-model="input" :type="visible ? 'text' : 'password'" placeholder="bn_live_…" spellcheck="false" autocomplete="off" required />
          <button type="button" class="icon-button" :aria-label="visible ? '隱藏 token' : '顯示 token'" @click="visible = !visible"><EyeOff v-if="visible" :size="18" /><Eye v-else :size="18" /></button>
        </div>
        <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
        <button type="submit" class="button primary" :disabled="busy">{{ busy ? '驗證中…' : '驗證並開啟文件' }} <ArrowRight :size="17" /></button>
      </form>
    </div>
    <div class="lock-note"><ShieldCheck :size="18" /><span>只有 BottleNeko 管理員能發放和管理 token。</span></div>
    <div class="docs-release-link"><a class="text-link" :href="changelogPath">查看版本紀錄 <ChevronRight :size="15" /></a></div>
  </main>
  <main v-else class="public-main docs-open">
    <div class="docs-heading">
      <div><div class="breadcrumb"><BookOpen :size="16" /> API 文件 <ChevronRight :size="13" /> {{ unlocked.label }}</div><h1>API 文件</h1><p>有效的 token 可使用全部最新版牌組 API</p></div>
      <button class="button secondary" @click="lock"><LockKeyhole :size="16" /> 鎖定文件</button>
    </div>
    <div class="docs-layout">
      <nav class="surface docs-index" aria-labelledby="docs-index-title">
        <h2 id="docs-index-title">文件目錄</h2>
        <div class="docs-index-groups">
          <div>
            <h3>牌組查詢</h3>
            <a v-for="operation in deckOperations" :key="operation.id" :href="'#' + operation.id">{{ operation.name }}</a>
          </div>
          <div>
            <h3>串接文件</h3>
            <a href="#spec">SPEC 文件</a>
            <a href="#auth">Token 驗證</a>
            <a :href="changelogPath">版本紀錄</a>
            <a href="/feedback">開發者回饋</a>
          </div>
          <div>
            <h3>用量與限制</h3>
            <a href="#limits">限制說明</a>
            <a v-if="usageOperation" :href="'#' + usageOperation.id">查詢 token 用量</a>
          </div>
          <div>
            <h3>AI 串接</h3>
            <a href="#mcp">AI 與 MCP</a>
          </div>
        </div>
      </nav>
      <div class="docs-content">
        <p v-if="actionError" class="feedback error" role="alert">{{ actionError }}</p>
        <ApiOperation v-for="operation in deckOperations" :key="operation.id" :operation="operation" :bearer="bearer" @access-failure="accessFailure" />
        <section class="surface article" id="spec">
          <h2>SPEC 文件</h2>
          <p>OpenAPI 3.1 JSON 包含端點、參數、回應結構和狀態碼。Markdown 指南提供串接步驟與配額說明。</p>
          <div class="heading-actions article-actions">
            <button class="button secondary" :disabled="downloading" @click="download()"><Download :size="17" /> 下載 OpenAPI</button>
            <button class="button secondary" :disabled="downloading" @click="download(true)"><Download :size="17" /> 下載 Markdown 指南</button>
          </div>
        </section>
        <section class="surface article" id="auth">
          <h2>Token 驗證</h2>
          <p>將 token 存入開發者後端的密鑰設定。每次呼叫使用 <code>Authorization: Bearer &lt;TOKEN&gt;</code>，傳輸使用 HTTPS。</p>
        </section>
        <section class="surface article docs-limits" id="limits">
          <h2>用量與限制</h2>
          <p>一次可查詢 1–10 副牌組，配額按輸入的牌組數量計算，包含重複項與回傳 404 或 503 的項目。REST 與 MCP 共用同一把 token 的配額。</p>
          <p>分鐘配額於整分鐘重置，每日配額於台灣時間 08:00 重置。超額時依 <code>Retry-After</code> 等待，查詢用量免扣配額。</p>
          <dl aria-label="此 token 的配額">
            <div><dt>每分鐘</dt><dd>{{ usage ? number(usage.limits.perMinute.remaining) + ' / ' : '' }}{{ number(usage?.limits.perMinute.limit ?? unlocked.minuteLimit) }} 次</dd></div>
            <div><dt>每日</dt><dd>{{ usage ? number(usage.limits.perDay.remaining) + ' / ' : '' }}{{ number(usage?.limits.perDay.limit ?? unlocked.dayLimit) }} 次</dd></div>
            <div><dt>到期時間</dt><dd>{{ unlocked.expiresAt ? dateTime(unlocked.expiresAt) : '未設定' }}</dd></div>
          </dl>
          <small v-if="usage">顯示剩餘次數／上限</small>
          <button class="button subtle" :disabled="loadingUsage" @click="refreshUsage"><RefreshCcw :size="15" /> {{ loadingUsage ? '更新中…' : '更新用量' }}</button>
        </section>
        <ApiOperation v-if="usageOperation" :operation="usageOperation" :bearer="bearer" @access-failure="accessFailure" />
        <section class="surface article" id="mcp">
          <h2>AI 與 MCP</h2>
          <p>在支援自訂 Bearer 標頭的 MCP 用戶端加入 <code>{{ unlocked.origin }}/mcp</code>，傳輸方式選 <strong>Streamable HTTP</strong>。透過用戶端的密鑰設定帶入 <code>Authorization: Bearer &lt;TOKEN&gt;</code>。</p>
          <p>連線後，AI 可呼叫 <code>get_developer_guide</code> 取得最新版指南，或傳入 <code>format: "openapi"</code> 讀取 JSON 規格。牌組查詢與 REST API 共用配額。</p>
          <div class="heading-actions article-actions">
            <a class="button subtle" href="/docs/ai">公開 AI 串接指南</a>
          </div>
        </section>
      </div>
    </div>
  </main>
</template>
