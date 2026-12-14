<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Check, Clipboard, ClipboardList, Clock, Eye, FileClock, Gauge, KeyRound, LayoutDashboard, LogOut, Mail, Pause, Pencil, Play, Plus, RefreshCcw, RotateCcw, Search, Shield, X } from '@lucide/vue'
import Brand from './Brand.vue'
import AdminList from './AdminList.vue'
import AdminAuthentication from './AdminAuthentication.vue'
import TokenEditor from './TokenEditor.vue'
import Applications from './Applications.vue'
import { copyText, dateTime, normalizedSearch, number, request, statusLabels } from './client.js'
import { adminRoutes, adminSection } from '../shared/admin-routes.mjs'

const sections = [
  { id: 'overview', name: '總覽', icon: LayoutDashboard },
  { id: 'applications', name: '開發者申請', icon: ClipboardList },
  { id: 'tokens', name: 'Token 管理', icon: KeyRound },
  { id: 'usage', name: '使用紀錄', icon: Activity },
]
const selected = ref(adminSection(location.pathname, location.hash) ?? 'overview')
const data = ref(null)
const loading = ref(true)
const busy = ref(false)
const authConfig = ref(null)
const authConfigError = ref('')
const feedback = ref('')
const tokenSearch = ref('')
const tokenStatusFilter = ref('')
const tokenPage = ref(1)
const tokenPageSize = 20
const usageFilter = ref('')
const tokenFilter = ref('')
const logs = ref([])
const logLoading = ref(false)
const usagePage = ref(1)
const usageCursors = ref([null])
const usagePageSize = 25
const editor = ref(null)
const plaintext = ref('')
const copied = ref(false)
const revealDialog = ref(null)
const existingReveal = ref(false)
const deliveryNotice = ref('')
const revealing = ref(false)
const confirmDialog = ref(null)
const confirmAction = ref(null)
const historyDialog = ref(null)
const history = ref(null)
const active = computed(() => data.value?.tokens.filter(({ status }) => status === 'active').length ?? 0)
const today = computed(() => data.value?.series.at(-1) ?? { total: 0, limited: 0 })
const chartMax = computed(() => Math.max(1, ...data.value.series.map(({ total }) => total)))
const isTokenPage = computed(() => selected.value === 'tokens')
const hasTokenFilters = computed(() => Boolean(normalizedSearch(tokenSearch.value) || tokenStatusFilter.value))
const hasUsageFilters = computed(() => Boolean(tokenFilter.value || usageFilter.value))
const filteredTokens = computed(() => {
  const search = normalizedSearch(tokenSearch.value)
  const status = tokenStatusFilter.value
  return (data.value?.tokens ?? []).filter((token) => {
    if (status && token.status !== status) return false
    return !search || [token.label, token.partner, token.prefix].some((value) => normalizedSearch(value).includes(search))
  })
})
const tokenPageCount = computed(() => Math.max(1, Math.ceil(filteredTokens.value.length / tokenPageSize)))
const displayedTokens = computed(() => {
  const offset = (tokenPage.value - 1) * tokenPageSize
  return filteredTokens.value.slice(offset, offset + tokenPageSize)
})
const listPage = computed(() => isTokenPage.value ? tokenPage.value : usagePage.value)
const listHasNext = computed(() => isTokenPage.value ? tokenPage.value < tokenPageCount.value : usageCursors.value.length > usagePage.value)
const listLoading = computed(() => !isTokenPage.value && logLoading.value)
watch([tokenSearch, tokenStatusFilter], () => { tokenPage.value = 1 })
watch(tokenPageCount, (pages) => { tokenPage.value = Math.min(tokenPage.value, pages) })
let logRequest = 0
let revealRequest = 0

const eventLabels = { created: '建立 token', updated: '更新設定', paused: '暫停', resumed: '恢復', revoked: '撤銷', rotated: '以新 token 換發', rotation_replacement: '由換發建立', application_approved: '核准開發者申請', application_token_claimed: '開發者已領取 token', application_recovery_requested: '收到 token 補發請求', application_token_reissued: '管理員換發 token', application_token_self_reissued: '開發者自助換發 token', token_revealed: '查看完整 token' }
const shortDate = (time) => new Intl.DateTimeFormat('zh-TW', { timeZone: 'UTC', month: 'numeric', day: 'numeric' }).format(time)

async function loadDashboard() {
  try { data.value = await request('/manage/dashboard') }
  catch (error) {
    if (error.status === 401) await showLogin()
    else feedback.value = error.message
  } finally { loading.value = false }
}

async function loadAuthConfig() {
  authConfigError.value = ''
  try { authConfig.value = await request('/manage/auth-config') }
  catch { authConfigError.value = '目前無法載入管理台登入設定，請重新整理後再試。' }
}

async function showLogin(message = '') {
  data.value = null
  logs.value = []
  feedback.value = message
  clearSecrets()
  if (!authConfig.value) await loadAuthConfig()
}

async function login(proof) {
  await request('/manage/session', { method: 'POST', body: proof })
  await loadDashboard()
  if (data.value && selected.value === 'usage') await readUsage()
}

async function logout() {
  try {
    await request('/manage/session', { method: 'DELETE' })
    clearTokenFilters()
    await showLogin()
  } catch (error) { feedback.value = error.message }
}

async function select(id) {
  if (id !== selected.value) {
    pushAdminHistory(id, (window.history.state?.adminDepth ?? 0) + 1)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  await renderSection(id)
}

async function renderSection(id) {
  if (id !== selected.value) clearSecrets()
  selected.value = id
  feedback.value = ''
  if (id === 'usage') await readUsage()
}

function pushAdminHistory(id, depth) {
  window.history.pushState({ adminDepth: depth }, '', adminRoutes[id])
}

function initializeAdminHistory() {
  const current = window.history.state
  if (Number.isInteger(current?.adminDepth) && current.adminDepth >= 0) return
  // Keep a Back step inside admin even when the first visit used a deep link.
  window.history.replaceState({ adminDepth: -1 }, '', adminRoutes.overview)
  pushAdminHistory('overview', 0)
  if (selected.value !== 'overview') pushAdminHistory(selected.value, 1)
}

function restoreAdminSection(event) {
  if (event.state?.adminDepth === -1) {
    window.history.forward()
    return
  }
  const section = adminSection(location.pathname, location.hash)
  if (!section) return
  if (location.pathname !== adminRoutes[section]) {
    window.history.replaceState({ adminDepth: event.state?.adminDepth ?? 1 }, '', adminRoutes[section])
  }
  void renderSection(section)
}

function backInAdmin() {
  if (window.history.state?.adminDepth > 0) window.history.back()
  else void select('overview')
}

function clearTokenFilters() {
  tokenSearch.value = ''
  tokenStatusFilter.value = ''
}

function clearUsageFilters() {
  tokenFilter.value = ''
  usageFilter.value = ''
  return readUsage()
}

function changeListPage(direction) {
  if (isTokenPage.value) tokenPage.value += direction
  else void readUsage(usagePage.value + direction)
}

async function readUsage(page = 1) {
  const before = usageCursors.value[page - 1]
  if (before === undefined) return
  const version = ++logRequest
  logLoading.value = true
  if (page === 1) {
    logs.value = []
    usagePage.value = 1
    usageCursors.value = [null]
  }
  const params = new URLSearchParams({ limit: String(usagePageSize) })
  if (usageFilter.value) params.set('result', usageFilter.value)
  if (tokenFilter.value) params.set('id', tokenFilter.value)
  if (before) params.set('before', before)
  try {
    const result = await request('/manage/usage?' + params)
    if (version === logRequest) {
      logs.value = result.logs
      usagePage.value = page
      usageCursors.value = usageCursors.value.slice(0, page)
      if (result.next) usageCursors.value.push(result.next)
    }
  } catch (error) {
    if (version === logRequest) feedback.value = error.message
  } finally { if (version === logRequest) logLoading.value = false }
}

function clearReveal() {
  plaintext.value = ''
  copied.value = false
  deliveryNotice.value = ''
}

function clearSecrets() {
  revealRequest += 1
  revealing.value = false
  clearReveal()
}

async function reveal(value, existing = false, notice = '') {
  plaintext.value = value
  existingReveal.value = existing
  deliveryNotice.value = notice
  copied.value = false
  await nextTick()
  revealDialog.value?.showModal()
}

async function viewToken(token) {
  if (revealing.value) return
  const version = ++revealRequest
  revealing.value = true
  feedback.value = ''
  try {
    const result = await request(`/manage/tokens/${token.id}/reveal`, { method: 'POST' })
    if (version === revealRequest) await reveal(result.plaintext, true)
  } catch (error) {
    if (version !== revealRequest) return
    if (error.status === 401) await showLogin(error.message)
    else feedback.value = error.message
  } finally {
    if (version === revealRequest) revealing.value = false
  }
}

async function saveToken(values) {
  const id = editor.value.token?.id
  const applicationId = editor.value.application?.id
  const endpoint = applicationId ? `/manage/applications/${applicationId}/approve` : id ? '/manage/tokens/' + id : '/manage/tokens'
  const result = await request(endpoint, { method: id ? 'PUT' : 'POST', body: values })
  await loadDashboard()
  if (!applicationId) {
    if (!id) clearTokenFilters()
    await select('tokens')
  } else applicationRevision.value += 1
  editor.value = null
  const notices = {
    sent: '已從 bottleneko2021@gmail.com 寄出核准通知與一次性領取連結。',
    failed: '申請已核准。Gmail 寄送失敗，可從申請明細重試。',
    queued: '申請已核准。請完成 Gmail 設定後，從申請明細寄出通知。',
  }
  if (result.plaintext) await reveal(result.plaintext, false, applicationId ? notices[result.delivery] : '')
}

const applicationRevision = ref(0)
const applicationsView = ref(null)
function reviewToken(application) {
  editor.value = { application }
}

async function copyToken() {
  try {
    await copyText(plaintext.value)
    copied.value = true
  } catch {
    revealDialog.value.querySelector('input').select()
  }
}

async function action(token, type) {
  if (['revoke', 'rotate'].includes(type)) {
    confirmAction.value = { token, type }
    await nextTick()
    confirmDialog.value.showModal()
  } else await applyAction(token, type)
}

async function applyAction(token, type) {
  busy.value = true
  feedback.value = ''
  try {
    const result = await request(`/manage/tokens/${token.id}/${type}`, { method: 'POST' })
    confirmAction.value = null
    await loadDashboard()
    if (result.plaintext) await reveal(result.plaintext)
  } catch (error) {
    confirmAction.value = null
    feedback.value = error.message
  } finally { busy.value = false }
}

async function showHistory(token) {
  try {
    const result = await request(`/manage/tokens/${token.id}/history`)
    history.value = { token, events: result.events }
    await nextTick()
    historyDialog.value.showModal()
  } catch (error) { feedback.value = error.message }
}

async function showUsage(token) {
  tokenFilter.value = token.id
  usageFilter.value = ''
  await select('usage')
}

onMounted(async () => {
  initializeAdminHistory()
  window.addEventListener('popstate', restoreAdminSection)
  window.addEventListener('pagehide', clearSecrets)
  await loadDashboard()
  if (data.value && selected.value === 'usage') await readUsage()
})
onUnmounted(() => {
  window.removeEventListener('popstate', restoreAdminSection)
  window.removeEventListener('pagehide', clearSecrets)
})
</script>

<template>
  <main v-if="!data" class="admin-login">
    <div class="login-header"><Brand /></div>
    <section class="lock-card">
      <span class="feature-icon large"><Shield :size="26" /></span>
      <h1>管理員登入</h1>
      <p v-if="authConfig?.kind === 'firebase'">請使用已授權的 BottleNeko 帳號登入。</p>
      <p v-else>管理開發者的 token、API 權限及使用紀錄。</p>
      <AdminAuthentication v-if="!loading && authConfig" :config="authConfig" :authorize="login" />
      <p v-else-if="!authConfigError" role="status">正在確認登入狀態…</p>
      <p v-if="authConfigError || feedback" class="feedback error" role="alert">{{ authConfigError || feedback }}</p>
    </section>
    <a class="back-link" href="/"><ArrowLeft :size="15" /> 返回平台首頁</a>
  </main>

  <div v-else class="admin-shell">
    <aside class="sidebar">
      <Brand />
      <div class="sidebar-main">
        <nav aria-label="管理導覽">
          <button v-for="entry in sections" :key="entry.id" :class="{ selected: selected === entry.id }" :aria-current="selected === entry.id ? 'page' : undefined" @click="select(entry.id)"><component :is="entry.icon" :size="19" /> {{ entry.name }}</button>
        </nav>
      </div>
      <div class="sidebar-bottom"><a href="/docs" aria-label="API 文件"><BookOpen :size="18" /> <span>API 文件</span> <ArrowUpRight :size="14" /></a><button aria-label="登出" @click="logout"><LogOut :size="18" /> <span>登出</span></button></div>
    </aside>
    <main class="admin-main">
      <header class="admin-top"><span>平台管理</span><span v-if="data.mode === 'test'" class="pill neutral"><span></span> 測試環境</span></header>
      <div class="admin-content">
        <div class="page-heading">
          <div>
            <button v-if="selected !== 'overview'" class="button subtle admin-back" @click="backInAdmin"><ArrowLeft :size="16" /> 返回上一頁</button>
            <h1>{{ sections.find(({ id }) => id === selected).name }}</h1>
            <p v-if="selected === 'overview'">掌握開發者的存取權限與 API 使用情況。</p>
            <p v-else-if="selected === 'applications'">審核公開申請、發放 API token 並確認寄信狀態。</p>
            <p v-else-if="selected === 'tokens'">發放、調整與停用每個開發者的 token。</p>
            <p v-else>查閱各 token 的 API 呼叫與文件存取。紀錄保留 {{ data.retentionDays }} 天。</p>
          </div>
          <button v-if="selected === 'overview' || selected === 'tokens'" class="button primary" @click="editor = {}"><Plus :size="18" /> 建立 token</button>
          <button v-else-if="selected === 'usage'" class="button secondary" :disabled="logLoading" @click="readUsage()"><RefreshCcw :size="17" /> 重新整理</button>
          <div v-else-if="selected === 'applications'" class="page-actions">
            <button class="button secondary" :disabled="!applicationsView || applicationsView.loading" aria-label="重新整理申請" @click="applicationsView?.refresh()"><RefreshCcw :size="17" /> 重新整理</button>
            <button class="button secondary" @click="applicationsView?.openMailSettings()"><Mail :size="18" /> Gmail 寄信設定</button>
          </div>
        </div>
        <p v-if="feedback" class="feedback error" role="alert">{{ feedback }}</p>

        <template v-if="selected === 'overview'">
          <div class="metrics">
            <article class="surface metric"><span class="feature-icon"><KeyRound :size="19" /></span><div><h2>有效 token</h2><strong>{{ number(active) }}</strong><p>共發放 {{ number(data.tokens.length) }} 把</p></div></article>
            <article class="surface metric"><span class="feature-icon mint"><Activity :size="19" /></span><div><h2>今日計入配額</h2><strong>{{ number(today.total) }}</strong><p>UTC 00:00 起</p></div></article>
            <article class="surface metric"><span class="feature-icon peach"><Gauge :size="19" /></span><div><h2>今日超限</h2><strong>{{ number(today.limited) }}</strong><p>回應 HTTP 429</p></div></article>
          </div>
          <section class="surface panel chart-panel">
            <header><div><h2>API 使用趨勢</h2><p>最近七天計入配額的呼叫量（UTC）</p></div><span class="chart-key"><span></span> API 呼叫</span></header>
            <div class="chart" aria-label="最近七天 API 呼叫量">
              <div v-for="day in data.series" :key="day.day">
                <span>{{ number(day.total) }}</span>
                <span class="chart-bar" :style="{ height: Math.max(3, day.total / chartMax * 98) + 'px' }"></span>
                <small>{{ shortDate(day.day) }}</small>
              </div>
            </div>
          </section>
          <section class="surface panel">
            <header><div><h2>最近使用紀錄</h2><p>近期的 API 呼叫及文件存取</p></div><button class="button subtle" @click="select('usage')">查看全部 <ArrowRight :size="15" /></button></header>
            <div v-if="!data.logs.length" class="empty"><span class="feature-icon"><Clock :size="22" /></span><strong>尚無使用紀錄</strong><p>開發者使用 token 後，紀錄會出現在這裡。</p></div>
            <div v-else class="table-scroll">
              <table class="data-table card-table" role="table"><thead><tr><th>時間</th><th>Token</th><th>路徑</th><th>狀態</th><th>耗時</th></tr></thead><tbody role="rowgroup">
                <tr v-for="log in data.logs" :key="log.id" role="row">
                  <td role="cell" data-label="時間">{{ dateTime(log.at) }}</td>
                  <td role="cell" class="list-identity"><strong>{{ log.label }}</strong></td>
                  <td role="cell" class="card-wide" data-label="路徑"><code>{{ log.route }}</code></td>
                  <td role="cell" data-label="狀態"><span class="pill" :class="log.status >= 400 ? 'warning' : 'good'">{{ log.status ?? '處理中' }}</span></td>
                  <td role="cell" data-label="耗時">{{ log.duration_ms == null ? '—' : log.duration_ms + ' ms' }}</td>
                </tr>
              </tbody></table>
            </div>
          </section>
        </template>

        <Applications v-if="selected === 'applications'" ref="applicationsView" :revision="applicationRevision" @approve="reviewToken" @session-expired="showLogin" />
        <AdminList
          v-if="isTokenPage || selected === 'usage'"
          :title="isTokenPage ? '已發放的 token' : '呼叫與存取紀錄'"
          :filter-label="isTokenPage ? '篩選 token' : '篩選使用紀錄'"
          :pagination-label="isTokenPage ? 'Token 管理分頁' : '使用紀錄分頁'"
          :filtered="isTokenPage ? hasTokenFilters : hasUsageFilters"
          :loading="listLoading"
          :page="listPage"
          :page-count="isTokenPage ? tokenPageCount : undefined"
          :has-next="listHasNext"
          @clear="isTokenPage ? clearTokenFilters() : clearUsageFilters()"
          @previous="changeListPage(-1)"
          @next="changeListPage(1)"
        >
          <template #summary>
            <p v-if="isTokenPage" aria-live="polite">{{ hasTokenFilters ? '符合 ' + number(filteredTokens.length) + ' / ' : '' }}{{ number(data.tokens.length) }} 筆</p>
            <p v-else aria-live="polite" :aria-busy="listLoading">本頁顯示 {{ number(logs.length) }} 筆符合條件的紀錄</p>
          </template>
          <template #filters>
            <template v-if="isTokenPage">
              <label>搜尋 token
                <span class="field-with-icon">
                  <Search :size="17" aria-hidden="true" />
                  <input v-model="tokenSearch" type="search" placeholder="名稱、開發者或前綴" autocomplete="off" spellcheck="false" />
                </span>
              </label>
              <label>狀態
                <select v-model="tokenStatusFilter"><option value="">所有狀態</option><option v-for="(label, value) in statusLabels" :key="value" :value="value">{{ label }}</option></select>
              </label>
            </template>
            <template v-else>
              <label>Token
                <select v-model="tokenFilter" @change="readUsage()"><option value="">所有 token</option><option v-for="token in data.tokens" :key="token.id" :value="token.id">{{ token.label }} · {{ token.prefix }}</option></select>
              </label>
              <label>結果
                <select v-model="usageFilter" @change="readUsage()"><option value="">所有結果</option><option value="success">成功</option><option value="error">錯誤</option><option value="limited">超出配額</option></select>
              </label>
            </template>
          </template>
          <template v-if="isTokenPage">
            <div v-if="!displayedTokens.length" class="empty"><span class="feature-icon"><KeyRound :size="23" /></span><strong>{{ hasTokenFilters ? '找不到符合條件的 token' : '尚未發放 token' }}</strong><p v-if="!hasTokenFilters">建立 token 後，就能將授權交給開發者。</p><button v-if="!hasTokenFilters" class="button primary" @click="editor = {}"><Plus :size="17" /> 建立 token</button></div>
            <div v-else class="table-scroll">
              <table class="data-table token-table card-table" role="table"><thead><tr><th>Token／開發者</th><th>狀態</th><th>配額</th><th>到期／最近使用</th><th>操作</th></tr></thead><tbody role="rowgroup">
                <tr v-for="token in displayedTokens" :key="token.id" role="row">
                  <td role="cell" class="list-identity"><strong>{{ token.label }}</strong><small>{{ token.partner }} · <code>{{ token.prefix }}…</code></small><small v-if="!token.can_reveal">舊版 token，僅存雜湊</small></td>
                  <td role="cell" data-label="狀態"><span class="pill" :class="token.status === 'active' ? 'good' : token.status === 'paused' ? 'warning' : 'neutral'"><span></span>{{ statusLabels[token.status] }}</span><small v-if="token.commercial">已核准商用</small></td>
                  <td role="cell" data-label="配額"><strong>{{ number(token.used_today) }} / {{ number(token.day_limit) }}</strong><small>{{ number(token.minute_limit) }} 次／分鐘</small></td>
                  <td role="cell" class="card-wide" data-label="到期／最近使用"><span>{{ token.expires_at ? dateTime(token.expires_at) : '未設定到期' }}</span><small>{{ dateTime(token.last_used) }}</small></td>
                  <td role="cell" class="card-actions"><div class="row-actions">
                    <button v-if="token.can_reveal" class="icon-button" aria-label="查看完整 token" title="查看與複製完整 token" :disabled="revealing" @click="viewToken(token)"><Eye :size="17" /></button>
                    <button class="icon-button" aria-label="查看使用紀錄" title="使用紀錄" @click="showUsage(token)"><Activity :size="17" /></button>
                    <button class="icon-button" aria-label="查看管理紀錄" title="管理紀錄" @click="showHistory(token)"><FileClock :size="17" /></button>
                    <template v-if="token.status !== 'revoked'">
                      <button class="icon-button" aria-label="編輯 token" title="編輯配額與到期時間" @click="editor = { token }"><Pencil :size="17" /></button>
                      <button v-if="token.status === 'active'" class="icon-button" aria-label="暫停 token" title="暫停" :disabled="busy" @click="action(token, 'pause')"><Pause :size="17" /></button>
                      <button v-if="token.status === 'paused'" class="icon-button" aria-label="恢復 token" title="恢復" :disabled="busy" @click="action(token, 'resume')"><Play :size="17" /></button>
                      <button v-if="token.status === 'active'" class="icon-button" aria-label="換發 token" title="換發" :disabled="busy" @click="action(token, 'rotate')"><RotateCcw :size="17" /></button>
                      <button class="icon-button danger-quiet" aria-label="撤銷 token" title="撤銷" :disabled="busy" @click="action(token, 'revoke')"><X :size="17" /></button>
                    </template>
                  </div></td>
                </tr>
              </tbody></table>
            </div>
          </template>
          <template v-else>
            <div v-if="logLoading && !logs.length" class="empty" role="status">正在載入使用紀錄…</div>
            <div v-else-if="!logs.length" class="empty"><span class="feature-icon"><Activity :size="22" /></span><strong>尚無符合條件的紀錄</strong></div>
            <div v-else class="table-scroll" :aria-busy="logLoading">
              <table class="data-table card-table" role="table"><thead><tr><th>時間</th><th>Token／開發者</th><th>要求</th><th>狀態</th><th>計入配額</th><th>耗時</th><th>請求 ID</th></tr></thead><tbody role="rowgroup">
                <tr v-for="log in logs" :key="log.id" role="row">
                  <td role="cell" data-label="時間"><time :datetime="new Date(log.at).toISOString()">{{ dateTime(log.at) }}</time></td>
                  <td role="cell" class="list-identity"><strong>{{ log.label }}</strong><small>{{ log.partner }} · <code>{{ log.prefix }}…</code></small></td>
                  <td role="cell" class="card-wide" data-label="要求"><span class="method">{{ log.method }}</span> <code>{{ log.route }}</code></td>
                  <td role="cell" data-label="狀態"><span class="pill" :class="log.status == null ? 'neutral' : log.status >= 400 ? 'warning' : 'good'"><span></span>{{ log.status ?? '處理中' }}</span></td>
                  <td role="cell" data-label="計入配額">{{ log.charged ? number(log.charged) + ' 次' : '否' }}</td>
                  <td role="cell" data-label="耗時">{{ log.duration_ms == null ? '—' : log.duration_ms + ' ms' }}</td>
                  <td role="cell" data-label="請求 ID"><code :title="log.id">{{ log.id.slice(0, 8) }}…</code></td>
                </tr>
              </tbody></table>
            </div>
          </template>
        </AdminList>
      </div>
    </main>

    <TokenEditor v-if="editor" :token="editor.token" :application="editor.application" :save="saveToken" @close="editor = null" />
    <dialog v-if="plaintext" ref="revealDialog" class="modal compact" aria-labelledby="token-reveal-title" @cancel.prevent="clearReveal">
      <header class="modal-header"><span class="feature-icon mint"><Check :size="23" /></span></header>
      <h2 id="token-reveal-title">{{ existingReveal ? '完整 token' : 'Token 已建立' }}</h2>
      <p v-if="deliveryNotice" role="status">{{ deliveryNotice }}</p>
      <p>{{ existingReveal ? '請透過安全管道交給持有這把 token 的開發者。' : '可立即複製，也可日後在 Token 管理查看。' }}</p>
      <label class="stack">{{ existingReveal ? 'Token 字串' : '新 token' }}<input class="mono" :value="plaintext" readonly @focus="$event.target.select()" /></label>
      <footer class="modal-actions"><button class="button secondary" @click="clearReveal">完成</button><button class="button primary" @click="copyToken"><Clipboard :size="17" /> {{ copied ? '已複製' : '複製 token' }}</button></footer>
    </dialog>
    <dialog v-if="confirmAction" ref="confirmDialog" class="modal compact" aria-labelledby="token-action-title" @cancel.prevent="!busy && (confirmAction = null)">
      <header class="modal-header"><span class="feature-icon peach"><KeyRound :size="22" /></span></header><h2 id="token-action-title">{{ confirmAction.type === 'rotate' ? '換發 token' : '撤銷 token' }}</h2>
      <p v-if="confirmAction.type === 'rotate'">系統將建立沿用目前設定的新 token。「{{ confirmAction.token.label }}」的舊 token 會立即失效，新 token 會重新計算配額。</p>
      <p v-else>「{{ confirmAction.token.label }}」的 token 將永久失效，先前的使用紀錄仍可查閱。</p>
      <footer class="modal-actions"><button class="button secondary" :disabled="busy" @click="confirmAction = null">取消</button><button class="button danger" :disabled="busy" @click="applyAction(confirmAction.token, confirmAction.type)">{{ busy ? '處理中…' : confirmAction.type === 'rotate' ? '確認換發' : '確認撤銷' }}</button></footer>
    </dialog>
    <dialog v-if="history" ref="historyDialog" class="modal compact" aria-labelledby="token-history-title" @cancel.prevent="history = null">
      <header class="modal-header"><span class="feature-icon"><FileClock :size="22" /></span><button class="icon-button" aria-label="關閉紀錄" @click="history = null"><X :size="21" /></button></header><h2 id="token-history-title">管理紀錄</h2><p>{{ history.token.label }} · {{ history.token.prefix }}…</p>
      <ul class="event-list"><li v-for="(event, index) in history.events" :key="index"><strong>{{ eventLabels[event.event] ?? event.event }}</strong><time>{{ dateTime(event.at) }}</time></li></ul>
    </dialog>
  </div>
</template>
