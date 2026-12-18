<script setup>
import { locale, t } from './i18n.js'
import { imageAlt } from '../shared/site-head.mjs'
import { localizeInfo, socialLocales } from '../shared/i18n.mjs'
import { watch, onMounted, onUnmounted, ref } from 'vue'
import { ArrowDown, ArrowRight, ArrowUpRight, BookOpen, ChevronRight, ClipboardList, CodeXml, History, House, KeyRound, LockKeyhole, MessageSquare, ShieldCheck, UserRound } from '@lucide/vue'
import LocalePicker from './LocalePicker.vue'
import Brand from './Brand.vue'
import DeveloperAccess from './DeveloperAccess.vue'
import Admin from './Admin.vue'
import { adminSection } from '../shared/admin-routes.mjs'
import PartnerForm from './PartnerForm.vue'
import ClaimToken from './ClaimToken.vue'
import RecoverToken from './RecoverToken.vue'
import Changelog from './Changelog.vue'
import Feedback from './Feedback.vue'
import { changelogPath } from '../shared/api-changelog.mjs'
import { feedbackPath } from '../shared/feedback.mjs'
import { legalDocuments } from '../shared/legal.mjs'
import { pageInfo } from '../shared/site-pages.mjs'
import { recoveryPath, recoveryTitle } from '../shared/token-recovery.mjs'

const initialPage = location.pathname
const page = ref(initialPage)
const usesToken = path => path === '/developer' || path === '/docs'
function syncPage() {
  page.value = location.pathname
  // These two views can switch without a fresh HTML response.
  const { title, description, robots } = localizeInfo(locale.value, pageInfo(page.value))
  document.title = title
  const canonical = document.head.querySelector('link[rel="canonical"]')
  if (!canonical) return
  document.head.querySelector('meta[property="og:locale"]').content = socialLocales[locale.value]
  document.head.querySelector('meta[property="og:site_name"]').content = t('BottleNeko 開發者平台')
  for (const tag of document.head.querySelectorAll('meta[property="og:image:alt"], meta[name="twitter:image:alt"]')) tag.content = t(imageAlt)
  canonical.href = new URL(page.value, canonical.href).href
  document.head.querySelector('meta[property="og:url"]').content = canonical.href
  document.head.querySelector('meta[name="robots"]').content = robots
  for (const tag of document.head.querySelectorAll('meta[property="og:title"], meta[name="twitter:title"]')) tag.content = title
  for (const tag of document.head.querySelectorAll('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]')) tag.content = description
}

// Only the two token-protected views share this in-memory session.
function followDeveloperLink(event) {
  if (!usesToken(page.value) || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link = event.target.closest('a')
  if (!link || link.target || !usesToken(link.getAttribute('href'))) return
  event.preventDefault()
  if (link.pathname !== page.value) {
    history.pushState(null, '', link.pathname)
    syncPage()
  } else if (location.hash) {
    history.pushState(null, '', link.pathname)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  }
  window.scrollTo({ top: 0, behavior: 'instant' })
}

watch(locale, syncPage, { immediate: true })
if (usesToken(initialPage)) {
  onMounted(() => window.addEventListener('popstate', syncPage))
  onUnmounted(() => window.removeEventListener('popstate', syncPage))
}

</script>

<template>
  <Admin v-if="adminSection(page)" />
  <div v-else class="public-shell" @click="followDeveloperLink">
    <header class="public-header">
      <div class="public-header-inner">
        <Brand />
        <nav :aria-label="t('主要導覽')" class="public-nav">
          <a href="/" class="home-tab" :aria-current="page === '/' ? 'page' : undefined"><House :size="18" /> <span>{{ t('首頁') }}</span></a>
          <a href="/docs" :aria-current="page === '/docs' ? 'page' : undefined"><BookOpen :size="18" /> <span>{{ t('API 文件') }}</span></a>
          <a :href="changelogPath" :aria-current="page === changelogPath ? 'page' : undefined"><History :size="18" /> <span>{{ t('版本紀錄') }}</span></a>
          <a :href="feedbackPath" :aria-current="page === feedbackPath ? 'page' : undefined"><MessageSquare :size="18" /> <span>{{ t('寫回饋') }}</span></a>
          <a href="/apply" :aria-label="t('開發者申請')" :aria-current="page === '/apply' ? 'page' : undefined"><ClipboardList :size="18" /> <span class="long-tab-label">{{ t('開發者申請') }}</span><span class="short-tab-label" aria-hidden="true">{{ t('申請') }}</span></a>
          <a href="/admin"><LockKeyhole :size="15" /> <span>{{ t('管理台') }}</span></a>
        </nav>
        <LocalePicker />
        <a class="button developer-link" href="/developer" :aria-current="page === '/developer' ? 'page' : undefined"><UserRound :size="16" /> {{ t('開發者管理') }}</a>
      </div>
    </header>

    <DeveloperAccess v-if="usesToken(page)" :management="page === '/developer'" />
    <Changelog v-else-if="page === changelogPath" />
    <Feedback v-else-if="page === feedbackPath" />
    <PartnerForm v-else-if="page === '/apply'" />
    <ClaimToken v-else-if="page === '/claim'" />
    <RecoverToken v-else-if="page === recoveryPath" />
    <main v-else class="public-main">
      <section class="hero">
        <div class="hero-copy">
          <div class="hero-tag"><span class="status-dot"></span> {{ t('BottleNeko 開發者平台') }}</div>
          <h1>{{ t('將 BottleNeko') }}<br />{{ t('接入你的') }}<span>{{ t('應用。') }}</span></h1>
          <p>{{ t('使用 BottleNeko 發給你的 token，查閱獲准的 API 文件，並將公開牌組匯入你的服務。') }}</p>
          <div class="hero-actions">
            <a class="button primary" href="/apply">{{ t('申請 API 存取') }} <ArrowRight :size="18" /></a>
            <a class="button subtle" href="#getting-started">{{ t('串接步驟') }} <ArrowDown :size="16" /></a>
          </div>
        </div>
        <div class="access-preview" :aria-label="t('API 存取流程')">
          <div class="preview-top"><span><CodeXml :size="19" /> {{ t('API 存取') }}</span><LockKeyhole :size="17" /></div>
          <div class="preview-tile">
            <div class="preview-icon"><KeyRound :size="19" /></div>
            <div><strong>{{ t('開發者 token') }}</strong><p>{{ t('由 BottleNeko 管理員建立') }}</p></div>
          </div>
          <div class="preview-line"></div>
          <div class="preview-tile">
            <div class="preview-icon success"><ShieldCheck :size="19" /></div>
            <div><strong>{{ t('核准的 API') }}</strong><p>{{ t('依 token 查閱文件與使用配額') }}</p></div>
          </div>
          <div class="preview-bottom"><span class="terminal-prompt">$</span> Authorization: Bearer <span class="terminal-secret">••••••••</span></div>
        </div>
      </section>
      <section class="steps" id="getting-started">
        <div class="section-title">
          <h2>{{ t('串接步驟') }}</h2>
          <p>{{ t('填寫開發者申請，由 BottleNeko 管理員審核 API 存取權限。') }}</p>
        </div>
        <div class="steps-grid">
          <article><span class="feature-icon"><KeyRound :size="21" /></span><h3>{{ t('取得 token') }}</h3><p>{{ t('申請時請設定並保存應用名稱。核准後從信件領取 token，換發時需填原名稱並驗證原信箱。') }}</p></article>
          <article><span class="feature-icon"><BookOpen :size="21" /></span><h3>{{ t('查閱文件') }}</h3><p>{{ t('輸入 token 後查看使用方式、範例、錯誤回應，或下載 OpenAPI 檔案。') }}</p></article>
          <article><span class="feature-icon"><CodeXml :size="21" /></span><h3>{{ t('在後端呼叫 API') }}</h3><p>{{ t('將 token 存在伺服端，透過 Authorization 標頭呼叫。') }}</p></article>
        </div>
        <a class="text-link" href="/docs">{{ t('前往 API 文件') }} <ChevronRight :size="16" /></a>
      </section>
    </main>
    <footer class="public-footer">
      <span>{{ t('BottleNeko 開發者平台') }}</span>
      <a href="/docs/ai">{{ t('AI 串接指南') }}</a>
      <a :href="recoveryPath" :aria-current="page === recoveryPath ? 'page' : undefined">{{ t(recoveryTitle) }}</a>
      <a v-for="document in legalDocuments" :key="document.id" :href="'/legal/' + document.id">{{ t(document.title) }}</a>
      <a href="https://bottleneko.app" target="_blank" rel="noopener noreferrer">{{ t('BottleNeko 官網') }} <ArrowUpRight :size="15" /></a>
    </footer>
  </div>
</template>
