<script setup>
import { t, Message } from './i18n.js'
import { watch, computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ArrowRight, BookOpen, ChevronDown, CodeXml, Download, Fingerprint,
  KeyRound, Layers, List, LockKeyhole, MonitorSmartphone, RefreshCcw, Search,
} from '@lucide/vue'
import { dateTime, number, request } from './client.js'
import { receiptSubject, recoveryPath, recoveryReminder, recoveryTitle } from '../shared/token-recovery.mjs'
import { changelogPath } from '../shared/api-changelog.mjs'
import { requestExamples } from './request-examples.js'
import GuideCode from './GuideCode.vue'
import ApiOperation from './ApiOperation.vue'
import LoginGuide from './LoginGuide.vue'
import './docs.css'

const props = defineProps({ unlocked: { type: Object, required: true }, bearer: { type: String, required: true } })
const emit = defineEmits(['lock'])
const groups = computed(() => [
  [t('開始使用'), [
    ['start', t('快速開始'), t('入門 第一個請求 教學')],
    ['auth', t('Token 驗證'), t('環境變數 金鑰 Bearer 應用名稱 補發 換發 信箱')],
    ['local', t('本機開發'), t('localhost HTTP HTTPS Port 測試')],
  ]],
  [t('WS 公開牌組'), props.unlocked.operations.filter(op => op.charged)
    .map(op => [op.id, t(op.name), op.path + t(' json txt card 卡號 張數 批次 curl node python'), op.method])],
  [t('貓罐子登入'), [
    ['bottleneko-sdk', t('瀏覽器 SDK'), t('OAuth 登入 彈窗 JavaScript HTML clientId')],
    ['my-decks', t('我的牌組列表'), t('私人 分頁 cursor /api/ws/me/decks decks.read'), 'GET'],
    ['bottleneko-sign-in', t('後端身分驗證'), t('OIDC OpenID Connect PKCE OAuth callback 回呼')],
  ]],
  [t('用量與支援'), [
    ['limits', t('限制說明'), t('配額 重置 限流 429')],
    ['getTokenUsage', t('查詢 token 用量'), t('/api/token/usage 剩餘'), 'GET'],
    ['errors', t('錯誤排查'), t('錯誤碼 400 401 403 404 429 503 invalid_request deck_not_found rate_limited service_unavailable invalid_origin invalid_client invalid_token popup_blocked popup_closed access_denied login_timeout login_in_progress network_error invalid_response')],
    ['spec', t('SPEC 文件'), t('下載 OpenAPI Markdown')],
    ['mcp', t('AI 與 MCP'), t('工具 串接 AI')],
  ]],
])
const tasks = computed(() => [
  ['queryWsDeck', Layers, t('匯入公開牌組'), t('用牌組代碼，取得卡號、張數或卡片效果。'), 'REST API'],
  ['bottleneko-sdk', MonitorSmartphone, t('讓訪客選擇自己的牌組'), t('開啟登入彈窗，取得本人同意後讀取牌組列表。'), 'JavaScript SDK'],
  ['bottleneko-sign-in', Fingerprint, t('用貓罐子帳號登入你的網站'), t('由後端驗證使用者身分，建立網站的登入狀態。'), 'OpenID Connect'],
])
const pages = computed(() => groups.value.flatMap(([, items]) => items.map(([id, title]) => ({ id, title }))))
const search = ref('')
const expanded = ref(false)
const article = ref(null)
const menuButton = ref(null)
const filter = computed(() => search.value.trim().toLowerCase())
const matches = computed(() => groups.value.map(([group, items]) => [group,
  items.filter(item => [group, ...item].join(' ').toLowerCase().includes(filter.value)),
]).filter(([, items]) => items.length))
const currentId = ref('start')
const current = computed(() => pages.value.find(p => p.id === currentId.value) ?? pages.value[0])
watch(current, ({ title }) => {
  if (location.pathname === '/docs') document.title = title + t('｜API 文件 · BottleNeko')
}, { immediate: true })
const next = computed(() => pages.value[pages.value.findIndex(p => p.id === current.value.id) + 1])
const quickExample = computed(() => requestExamples(props.unlocked.origin + '/api/token/usage'))
const setupExamples = {
  Bash: 'read -rsp "BottleNeko token: " BOTTLENEKO_TOKEN\necho\nexport BOTTLENEKO_TOKEN',
  zsh: 'read -rs "BOTTLENEKO_TOKEN?BottleNeko token: "\necho\nexport BOTTLENEKO_TOKEN',
  PowerShell: '$env:BOTTLENEKO_TOKEN = Read-Host "BottleNeko token" -MaskInput',
}

function syncSection(focus = true) {
  if (location.pathname !== '/docs') return
  currentId.value = location.hash.slice(1)
  expanded.value = false
  search.value = ''
  nextTick(() => {
    if (!active) return
    if (focus) article.value?.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
  })
}
function navigate(event) {
  if (expanded.value && !event.target.closest('.manual-sidebar')) closeMenu()
  const link = event.target.closest('a[href^="#"]')
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  if (location.hash !== link.hash) history.pushState(null, '', link.hash)
  syncSection()
}
function closeMenu() {
  expanded.value = false
  search.value = ''
  menuButton.value?.focus()
}

const downloading = ref(false)
const actionError = ref('')
const usage = ref(null)
const loadingUsage = ref(false)
let active = true
function accessFailure(error) {
  if (!active) return
  if ([401, 403].includes(error.status)) {
    emit('lock', error.message)
  } else actionError.value = error.retryAfter ? error.message + ' ' + t('請在 {0} 秒後再試。', error.retryAfter) : error.message
}

async function refreshUsage() {
  const token = props.bearer
  if (!token || loadingUsage.value) return
  actionError.value = ''
  loadingUsage.value = true
  try {
    const snapshot = await request('/api/token/usage', { token })
    if (props.bearer === token) usage.value = snapshot
  } catch (error) {
    if (props.bearer === token) accessFailure(error)
  } finally { loadingUsage.value = false }
}

async function download(markdown = false) {
  downloading.value = true
  actionError.value = ''
  try {
    const token = props.bearer
    const downloaded = await request(markdown ? '/api/docs/guide.md' : '/api/docs/openapi.json', { token, markdown })
    if (!active || props.bearer !== token) return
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

onMounted(() => {
  syncSection(false)
  refreshUsage()
  window.addEventListener('popstate', syncSection)
  window.addEventListener('hashchange', syncSection)
})
onBeforeUnmount(() => {
  active = false
  window.removeEventListener('popstate', syncSection)
  window.removeEventListener('hashchange', syncSection)
  if (location.pathname === '/docs') document.title = t('API 文件｜BottleNeko')
})
</script>

<template>
  <main class="public-main manual" @click="navigate">
    <header class="manual-top">
      <h1><BookOpen :size="21" /> {{ t('API 文件') }}</h1>
      <div class="manual-app">
        <span><KeyRound :size="15" /> <span><Message text="應用名稱 · {0}">{{ unlocked.label }}</Message></span></span>
        <button class="button secondary" @click="emit('lock')"><LockKeyhole :size="15" /> {{ t('鎖定文件') }}</button>
      </div>
    </header>
    <div class="manual-layout">
      <aside class="manual-sidebar" @keydown.esc="closeMenu">
        <button ref="menuButton" class="menu-toggle" :aria-expanded="expanded" aria-controls="manual-index" @click="expanded = !expanded">
          <List :size="19" /> {{ t('文件目錄') }} <span>{{ current.title }}</span><ChevronDown :size="16" />
        </button>
        <nav id="manual-index" class="manual-index" :aria-label="t('文件目錄')" :class="{ expanded }">
          <label class="manual-search"><Search :size="16" /><input v-model="search" type="search" :aria-label="t('搜尋文件')" :placeholder="t('搜尋主題或 API')" /></label>
          <div v-for="[group, links] in matches" :key="group">
            <h2>{{ group }}</h2>
            <a v-for="[id, title, , method] in links" :key="id" :href="'#' + id" :aria-current="current.id === id ? 'page' : undefined">
              {{ title }}<span v-if="method" aria-hidden="true" class="method" :class="{ post: method === 'POST' }">{{ method }}</span>
            </a>
          </div>
          <p v-if="!matches.length">{{ t('找不到主題。') }}<button type="button" class="button subtle" @click="search = ''">{{ t('清除搜尋') }}</button></p>
        </nav>
      </aside>
      <article ref="article" tabindex="-1" class="manual-body" :aria-label="current.title">
        <p v-if="actionError" class="feedback error" role="alert">{{ actionError }}</p>
        <section v-if="current.id === 'start'" id="start">
          <h2>{{ t('快速開始') }}</h2>
          <p class="lead">{{ t('查詢公開牌組只需要開發者 token。讀取個人牌組還需要訪客登入並授權。') }}</p>
          <div class="task-list">
            <a v-for="[id, icon, title, hint, kind] in tasks" :key="id" :href="'#' + id">
              <span class="task-icon"><component :is="icon" :size="21" /></span>
              <div><strong>{{ title }}</strong><p>{{ hint }}</p></div>
              <small>{{ kind }}</small><ArrowRight :size="17" />
            </a>
          </div>
          <h3>{{ t('先完成第一個請求') }}</h3>
          <p>{{ t('在本機或後端查詢用量，確認 token 有效。這次查詢不扣牌組配額。') }}</p>
          <ol class="manual-steps">
            <li><Message text="在終端機{0}，再回到這裡。"><a href="#auth">{{ t('設定 BOTTLENEKO_TOKEN') }}</a></Message></li>
            <li><Message text="在同一個終端機執行一種範例。cURL 可直接貼入 Bash 或 zsh。使用 Node.js 18 以上版本時，存成 {0} 後執行 {1}，Python 3 請存成 {2} 後執行 {3}。"><code>check.mjs</code><code>node check.mjs</code><code>check.py</code><code>python3 check.py</code></Message></li>
          </ol>
          <GuideCode :examples="quickExample" />
          <p><Message text="成功時 {0} 為 {1}。{2} 表示今日剩餘次數。"><code>token.status</code><code>active</code><code>limits.perDay.remaining</code></Message></p>
          <div class="guide-note usage-check">
            <div><b><Message text="目前應用 · {0}"><bdi>{{ unlocked.label }}</bdi></Message></b><p>{{ usage ? t('今日剩餘 ') + number(usage.limits.perDay.remaining) + t(' 次') : loadingUsage ? t('查詢用量中…') : t('用量暫時無法讀取') }}</p></div>
            <a class="button secondary" href="#getTokenUsage">{{ t('在文件中試呼叫') }} <ArrowRight :size="15" /></a>
          </div>
        </section>
        <section v-else-if="current.id === 'auth'" id="auth">
          <h2>{{ t('Token 驗證') }}</h2>
          <p>{{ t('先確認程式在哪裡執行，再選擇要使用的憑證。') }}</p>
          <dl class="guide-list">
            <dt>{{ t('開發者 token') }}</dt><dd>{{ t('用於後端查公開牌組、查用量、MCP，以及解鎖這份文件。只在受控環境傳送。不可寫入前端、網址、Git 或日誌。') }}</dd>
            <dt>SDK clientId</dt><dd><Message text="公開的網站識別碼，可放進網頁。從{0}取得，用來開啟登入彈窗。"><a href="/developer">{{ t('開發者管理') }}</a></Message></dd>
            <dt>{{ t('使用者 access token') }}</dt><dd><Message text="訪客同意後由 SDK 短暫保管。讀取本人列表需要 {0} 權限。最長有效 15 分鐘，請勿持久保存。"><code>decks.read</code></Message></dd>
          </dl>
          <h3>{{ t('設定後端的環境變數') }}</h3>
          <p>{{ t('選擇使用中的終端機，貼上指令後再輸入 token。輸入時不會顯示密鑰。PowerShell 範例需要 7.1 或以上版本。') }}</p>
          <GuideCode :examples="setupExamples" />
          <p><Message text="回到{0}執行用量查詢。結束測試後請關閉終端機。部署時改用主機的密鑰設定，讓程式讀取同名變數。"><a href="#start">{{ t('快速開始') }}</a></Message></p>
          <h3>{{ t('請求標頭') }}</h3>
          <p><Message text="{0}，Bearer 和 token 之間保留一個空格。查公開牌組時填開發者 token，查個人列表時填對應的使用者 access token。"><code>Authorization: Bearer &lt;TOKEN&gt;</code></Message></p>
          <h3>{{ t('遺失或換發 token') }}</h3>
          <p class="guide-note"><Message text="{0}{1}忘記名稱時，請到原信箱搜尋「{2}」。若舊 token 的顯示名稱與申請信不同，請以信件為準。"><strong>{{ t('請保存應用名稱。') }}</strong><span>{{ t(recoveryReminder) }}</span>{{ receiptSubject }}</Message></p>
          <p><Message text="遺失密鑰時，請前往「{0}」。若已外洩，請立即聯絡管理員停用。領取新密鑰後，請同步更新後端和 MCP 設定。用量會延續，既有登入授權會失效。"><a :href="recoveryPath">{{ t(recoveryTitle) }}</a></Message></p>
        </section>
        <LoginGuide v-else-if="['local', 'bottleneko-sdk', 'my-decks', 'bottleneko-sign-in'].includes(current.id)" :topic="current.id" :unlocked="unlocked" />
        <section v-else-if="current.id === 'spec'" id="spec">
          <h2>{{ t('SPEC 文件') }}</h2>
          <p><Message text="新串接使用固定的 {0} 路徑。既有應用可沿用原網址與 token，無須隨版本更換網址。"><code>/api/</code></Message></p>
          <h3>OpenAPI 3.1</h3>
          <p>{{ t('匯入 Postman 等工具或用來產生型別。選擇端點後，依規格的 security 設定對應憑證。暫存或分享規格時請勿附上真實密鑰。') }}</p>
          <button class="button secondary" :disabled="downloading" @click="download()"><Download :size="17" /> {{ t('下載 OpenAPI') }}</button>
          <h3>{{ t('Markdown 指南') }}</h3>
          <p><Message text="提供可離線閱讀的參數、格式、用量及 OAuth 說明。下載後若要確認更新，請對照{0}。"><a :href="changelogPath">{{ t('版本紀錄') }}</a></Message></p>
          <button class="button secondary" :disabled="downloading" @click="download(true)"><Download :size="17" /> {{ t('下載 Markdown 指南') }}</button>
          <h3>{{ t('透過 API 取得文件') }}</h3>
          <p>{{ t('在後端使用開發者 token 驗證。下列範例會將規格寫入目前目錄，執行前請確認同名檔案可覆寫。') }}</p>
          <GuideCode :examples="{ cURL: 'curl --fail -H &quot;Authorization: Bearer $BOTTLENEKO_TOKEN&quot; &quot;' + unlocked.origin + '/api/docs/openapi.json&quot; -o bottleneko-openapi.json' }" />
        </section>
        <section v-else-if="current.id === 'limits'" class="docs-limits" id="limits">
          <h2>{{ t('用量與限制') }}</h2>
          <p>{{ t('公開牌組一次可查詢 1–10 副，配額按輸入的牌組數量計算，包含重複項與回傳 404 或 503 的項目。個人牌組列表每頁扣 1 次。REST、SDK 與 MCP 共用同一應用的配額。') }}</p>
          <p><Message text="分鐘配額於整分鐘重置，每日配額於台灣時間 08:00 重置。超額時依 {0} 等待，查詢用量免扣配額。"><code>Retry-After</code></Message></p>
          <dl :aria-label="t('此 token 的配額')">
            <div><dt>{{ t('每分鐘') }}</dt><dd><Message text="{0}{1} 次"><span>{{ usage ? number(usage.limits.perMinute.remaining) + ' / ' : '' }}</span>{{ number(usage?.limits.perMinute.limit ?? unlocked.minuteLimit) }}</Message></dd></div>
            <div><dt>{{ t('每日') }}</dt><dd><Message text="{0}{1} 次"><span>{{ usage ? number(usage.limits.perDay.remaining) + ' / ' : '' }}</span>{{ number(usage?.limits.perDay.limit ?? unlocked.dayLimit) }}</Message></dd></div>
            <div><dt>{{ t('到期時間') }}</dt><dd>{{ unlocked.expiresAt ? dateTime(unlocked.expiresAt) : t('未設定') }}</dd></div>
          </dl>
          <small v-if="usage">{{ t('顯示剩餘次數／上限') }}</small>
          <button class="button subtle" :disabled="loadingUsage" @click="refreshUsage"><RefreshCcw :size="15" /> {{ loadingUsage ? t('更新中…') : t('更新用量') }}</button>
          <h3>{{ t('怎麼計算？') }}</h3>
          <p>{{ t('單次批次送出 A、A、B，B 即使找不到，仍計 3 次。SDK 讀取 105 副牌組，每頁最多 100 副，合計 2 次。兩者共扣 5 次。') }}</p>
          <p>{{ t('建議由使用者主動送出查詢，並在送出後暫停按鈕，避免重複請求。收到 429 時，請等回應標頭指定的秒數後再試。') }}</p>
          <p><Message text="正式使用限核准用途。商用須另外取得書面核准，詳細條件見{0}。"><a href="/legal/api-usage" target="_blank" rel="noopener">{{ t('API 使用規範') }}</a></Message></p>
        </section>
        <section v-else-if="current.id === 'errors'" id="errors">
          <h2>{{ t('錯誤排查') }}</h2>
          <p><Message text="先看 HTTP 狀態和回應裡的 {0}。批次回應請檢查每一筆的 {1}，保留已成功的結果。"><code>error.code</code><code>status</code></Message></p>
          <GuideCode :label="t('錯誤回應')" :examples="{ '404 · JSON': JSON.stringify({ error: { code: 'DECK_NOT_FOUND', message: t('找不到牌組。') } }, null, 2) }" />
          <dl class="guide-list">
            <dt>{{ t('400 · 參數錯誤') }}</dt><dd>{{ t('確認只填牌組代碼、批次傳入 1–10 組字串，以及格式為 json、txt、card。列表的游標須來自同一次授權。') }}</dd>
            <dt>{{ t('401 · 憑證無效') }}</dt><dd><Message text="先用{0}確認開發者 token。若只有個人列表失敗，請清除私人資料並讓使用者重新授權。"><a href="#getTokenUsage">{{ t('用量查詢') }}</a></Message></dd>
            <dt>{{ t('403 · 來源受限') }}</dt><dd><Message text="核對網站的通訊協定、網域和連接埠。請在{0}檢查應用綁定的網站。"><a href="/developer">{{ t('開發者管理') }}</a></Message></dd>
            <dt>{{ t('404 · 找不到牌組') }}</dt><dd>{{ t('確認牌組仍公開且已上架。取得列表授權也無法查詢私人牌組內的卡片。') }}</dd>
            <dt>{{ t('429 · 超出配額') }}</dt><dd><Message text="依 {0} 等待，避免立即重送。{1}。"><code>Retry-After</code><a href="#limits">{{ t('查看剩餘配額') }}</a></Message></dd>
            <dt>{{ t('503 · 來源暫時無法使用') }}</dt><dd>{{ t('稍後只重試失敗的項目。通過授權的查詢可能已扣除配額。') }}</dd>
          </dl>
          <h3>{{ t('登入視窗與 SDK') }}</h3>
          <dl class="guide-list">
            <dt>invalid_client</dt><dd><Message text="核對公開 clientId 與 {0}。換過網域請重新複製範例。{1}。"><code>location.origin</code><a href="#local">{{ t('檢查本機環境') }}</a></Message></dd>
            <dt>popup_blocked</dt><dd><Message text="允許彈窗，在使用者點擊時直接呼叫 {0}，不要先等待其他請求。"><code>login()</code></Message></dd>
            <dt>popup_closed / access_denied / login_timeout</dt><dd><Message text="停止流程，等使用者主動再試。若看到 {0}，請等待前一次登入完成。"><code>login_in_progress</code></Message></dd>
            <dt>invalid_token / rate_limited</dt><dd>{{ t('憑證失效時清除列表並重新授權。用量不足時等待重置，重新登入不會增加配額。') }}</dd>
            <dt>network_error / invalid_response</dt><dd>{{ t('檢查網路、瀏覽器主控台及網站的內容安全政策。確認能載入 SDK、連線至發行者與 API，且彈窗仍可與原視窗通訊。') }}</dd>
          </dl>
          <p><Message text="仍無法解決時，請在{0}提供操作步驟、狀態碼及請求 ID。請移除所有 token、授權碼和私人資料。"><a href="/feedback" target="_blank" rel="noopener">{{ t('開發者回饋') }}</a></Message></p>
        </section>
        <section v-else-if="current.id === 'mcp'" id="mcp">
          <h2>{{ t('AI 與 MCP') }}</h2>
          <p>{{ t('讓支援 MCP 的工具取得最新版指南，並在你要求時查詢公開牌組。') }}</p>
          <ol class="manual-steps">
            <li><Message text="在用戶端新增遠端 MCP 伺服器，傳輸方式選 {0}，網址填 {1}。"><strong>Streamable HTTP</strong><code>{{ unlocked.origin }}/mcp</code></Message></li>
            <li><Message text="用戶端須支援自訂標頭。在密鑰設定加入 {0}。請勿把密鑰貼入對話或共享設定檔。"><code>{{ t('Authorization: Bearer &lt;開發者 token&gt;') }}</code></Message></li>
            <li>{{ t('重新連線，先請 AI 讀取指南及用量。下方提示不會要求查詢牌組。') }}</li>
          </ol>
          <GuideCode :examples="{ [t('提示範例')]: t('使用 get_developer_guide 讀取最新串接指南，接著呼叫 get_token_usage。\n請說明今天剩餘的查詢次數，先不要呼叫牌組工具。') }" />
          <h3>{{ t('可用工具') }}</h3>
          <dl class="guide-list">
            <dt>get_developer_guide</dt><dd><Message text="預設讀取 Markdown。指定 {0} 取得 JSON 規格。也可讀取 {1} 資源。"><code>format: &quot;openapi&quot;</code><code>developer-guide</code></Message></dd>
            <dt>get_token_usage</dt><dd>{{ t('取得目前用量及限制，免扣牌組配額。') }}</dd>
            <dt>query_ws_deck</dt><dd><Message text="傳入 {0} 和選用的 {1} 查一副公開牌組。"><code>code</code><code>format</code></Message></dd>
            <dt>query_ws_decks</dt><dd><Message text="傳入 {0} 陣列，逐筆檢查 {1} 裡的狀態。與 REST 共用配額。"><code>codes</code><code>results</code></Message></dd>
          </dl>
          <p><Message text="這些工具不能讀取使用者的私人列表。沒有支援密鑰標頭的用戶端時，可先看{0}。"><a href="/docs/ai" target="_blank" rel="noopener">{{ t('公開 AI 串接指南') }}</a></Message></p>
        </section>
        <ApiOperation v-for="op in unlocked.operations" v-show="current.id === op.id" :key="op.id" :operation="op" :origin="unlocked.origin"
          :bearer="bearer" @access-failure="accessFailure" @usage-change="refreshUsage" />
        <footer class="manual-next">
          <a v-if="current.id !== 'start'" href="#start"><CodeXml :size="16" /> {{ t('快速開始') }}</a>
          <a v-if="next" :href="'#' + next.id"><span>{{ t('下一篇') }}</span> {{ next.title }} <ArrowRight :size="16" /></a>
        </footer>
      </article>
    </div>
  </main>
</template>
