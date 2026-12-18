<script setup>
import { t } from './i18n.js'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowRight, Braces, Eye, EyeOff, KeyRound, LockKeyhole, MonitorSmartphone, ShieldCheck, Terminal } from '@lucide/vue'
import { request } from './client.js'
import { recoveryPath, recoveryTitle } from '../shared/token-recovery.mjs'
import DeveloperPanel from './DeveloperPanel.vue'
import Docs from './Docs.vue'

const props = defineProps({ management: Boolean })
const input = ref('')
const bearer = ref('')
const visible = ref(false)
const busy = ref(false)
const unlocked = ref(null)
const message = ref('')
let generation = 0

function lock(reason = '') {
  generation++
  busy.value = false
  input.value = ''
  visible.value = false
  bearer.value = ''
  unlocked.value = null
  message.value = reason
}

async function unlock(token) {
  if (!token || busy.value) return
  const current = generation
  busy.value = true
  message.value = ''
  try {
    const result = await request(props.management ? '/api/developer' : '/api/docs', { token })
    if (generation !== current) return
    bearer.value = token
    unlocked.value = result
    input.value = ''
    visible.value = false
  } catch (error) {
    if (generation === current) lock(error.message)
  } finally {
    if (generation === current) busy.value = false
  }
}

watch(() => props.management, () => {
  const token = bearer.value
  lock()
  if (token) unlock(token)
})
function leave() { lock() }
onMounted(() => window.addEventListener('pagehide', leave))
onUnmounted(() => window.removeEventListener('pagehide', leave))
</script>

<template>
  <main v-if="!unlocked" class="public-main" :class="management ? 'docs-lock' : 'docs-entry'">
    <div class="lock-card">
      <span class="feature-icon large"><LockKeyhole :size="26" /></span>
      <h1>{{ management ? t('開發者管理') : t('開啟 API 文件') }}</h1>
      <p v-if="management">{{ t('使用開發者 token 查看用量、配額及貓罐子登入設定。') }}</p>
      <p v-else>{{ t('請輸入從核准信領取的 token，查看串接步驟、程式範例與你的應用配額。') }}</p>
      <form class="stack" @submit.prevent="unlock(input.trim())">
        <label for="docs-token">{{ t('開發者 token') }}</label>
        <div class="field-with-icon">
          <KeyRound :size="19" />
          <input id="docs-token" v-model="input" :disabled="busy" :type="visible ? 'text' : 'password'" placeholder="bn_live_…" spellcheck="false" autocomplete="off" required />
          <button type="button" class="icon-button" :aria-label="visible ? t('隱藏 token') : t('顯示 token')" @click="visible = !visible"><EyeOff v-if="visible" :size="18" /><Eye v-else :size="18" /></button>
        </div>
        <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
        <button type="submit" class="button primary" :disabled="busy">{{ busy ? t('驗證中…') : management ? t('進入管理') : t('驗證並開啟文件') }} <ArrowRight :size="17" /></button>
      </form>
      <p class="token-hint"><ShieldCheck :size="16" />{{ t('同一分頁切換文件與管理時可沿用 token，鎖定或離開後清除。') }}</p>
      <div class="token-links">
        <a class="text-link" href="/apply">{{ t('申請開發者資格') }} <ArrowRight :size="15" /></a>
        <a class="text-link" :href="recoveryPath">{{ t(recoveryTitle) }}</a>
      </div>
    </div>
    <section v-if="!management" class="docs-topics" aria-labelledby="topics-heading">
      <h2 id="topics-heading">{{ t('串接指南') }}</h2>
      <ul>
        <li>
          <span class="feature-icon"><Braces :size="21" /></span>
          <div><h3>{{ t('匯入公開牌組') }}</h3><p>{{ t('查詢牌組、查詢多組牌組皆支援 JSON、卡片 TXT 與精簡卡片清單。') }}</p></div>
        </li>
        <li>
          <span class="feature-icon"><MonitorSmartphone :size="21" /></span>
          <div><h3>{{ t('在網站加入貓罐子登入') }}</h3><p>{{ t('用 JavaScript SDK 開啟登入視窗，取得訪客同意後讀取該帳號的牌組列表。') }}</p></div>
        </li>
        <li>
          <span class="feature-icon"><Terminal :size="21" /></span>
          <div><h3>{{ t('測試與排除錯誤') }}</h3><p>{{ t('比對請求和回應範例，查看用量限制，或下載 OpenAPI 規格供開發工具使用。') }}</p></div>
        </li>
      </ul>
    </section>
  </main>
  <DeveloperPanel v-else-if="management" :initial="unlocked" :bearer="bearer" @lock="lock" />
  <Docs v-else :unlocked="unlocked" :bearer="bearer" @lock="lock" />
</template>

<style scoped>
.docs-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  align-items: center;
  gap: 28px;
  width: 100%;
  background: var(--paper);
  padding: 22px max(16px, (100% - 490px) / 2) 38px;
}
.docs-entry .lock-card {
  max-width: none;
  margin: 0;
  padding: clamp(18px, 3.2vw, 36px);
  border-radius: 18px;
  background: var(--paper);
  box-shadow: 0 16px 48px #4021750d, 0 2px 5px #40217508;
  overflow-wrap: anywhere;
}
.stack { grid-template-columns: minmax(0, 1fr); }
.docs-entry .feature-icon.large { width: 46px; height: 46px; }
.field-with-icon input { min-height: 48px; padding-inline-end: 50px; font: 16px/1.5 var(--mono); }
.field-with-icon button { top: 2px; right: 2px; width: 44px; height: 44px; }
.lock-card .button { min-height: 46px; font-size: 15px; }
.lock-card .token-hint { display: flex; gap: 7px; margin-top: 12px; font-size: 13px; }
.token-hint svg { margin-top: 2px; color: var(--accent); }
.token-links { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 8px; margin-top: 20px; border-top: 1px solid var(--line); padding-top: 8px; margin-bottom: -9px; }
.token-links .text-link { min-height: 44px; gap: 4px; }
.docs-topics h2 { font-size: clamp(23px, 3.2vw, 36px); letter-spacing: -.03em; }
.docs-topics ul { list-style: none; display: grid; gap: 20px; margin: 16px 0 0; padding: 0; }
.docs-topics li { display: flex; gap: 14px; align-items: flex-start; }
.docs-topics h3 { margin-bottom: 5px; font-size: 16px; }
.docs-topics p { line-height: 1.75; }
@media (min-width: 768px) {
  .docs-entry {
    grid-template-columns: minmax(0, 1fr) minmax(332px, 45%);
    gap: clamp(38px, 7vw, 90px);
    padding: 54px max(36px, (100% - 980px) / 2);
  }
  .docs-topics { grid-area: 1 / 1; }
  .docs-topics ul { margin-top: 28px; gap: 26px; }
  .docs-topics h3 { font-size: 17px; }
  .docs-topics p { font-size: 15px; }
}
</style>
