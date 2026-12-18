<script setup>
import { t, Message } from './i18n.js'
import { computed, onMounted, reactive, ref } from 'vue'
import { ArrowRight, ArrowUpRight, FileCheck2, LockKeyhole, ShieldCheck } from '@lucide/vue'
import { dateTime, request } from './client.js'
import { legalVersion } from '../shared/legal.mjs'
import { recoveryPath, recoveryTitle } from '../shared/token-recovery.mjs'
import ApplicationNameNotice from './ApplicationNameNotice.vue'
import EmailVerification from './EmailVerification.vue'

const invite = /^#bn_inv_(?:live|test)_[A-Za-z0-9_-]{43}$/.test(location.hash) ? location.hash.slice(1) : ''
const access = ref(null)
const submittedName = ref('')
const loading = ref(Boolean(invite))
const busy = ref(false)
const message = ref('')
const proof = ref(null)
const sending = ref(false)
const accepted = ref(false)
const legalPath = '/legal/' + legalVersion + '/'
const form = reactive({
  partner: '', contact_name: '', contact_email: '', service: '', website: '', purpose: '', daily_estimate: '',
  commercial: false, commercial_details: '',
})

const completed = computed(() => ({
  pending: { title: t('申請已送出'), detail: t('收件確認與申請摘要會寄到你填寫的聯絡信箱。審核通過後，會另寄 token 領取連結。') },
  approved: { title: t('申請已核准'), detail: t('請查閱原聯絡信箱的領取信。'), support: true },
  already_pending: { title: t('這個應用已在審核中'), detail: t('審核通過後，領取連結會寄到原申請的聯絡信箱。') },
  already_approved: { title: t('這個應用已核准'), detail: t('請查閱原聯絡信箱的領取信。'), support: true },
  rejected: { title: t('申請已處理'), detail: t('如需進一步確認，請聯絡提供邀請的 BottleNeko 管理員。') },
  withdrawn: { title: t('申請已撤回'), detail: t('若重新需要 API 存取權限，請填寫公開申請表。') },
})[access.value?.status])

async function load() {
  message.value = ''
  if (!invite) return
  try {
    access.value = await request('/onboarding/application', { invitation: invite })
    form.partner = access.value.invited_partner
  } catch (error) { message.value = error.message }
  finally { loading.value = false }
}

async function submit() {
  if (busy.value || sending.value || !accepted.value || !proof.value) return
  busy.value = true
  message.value = ''
  try {
    const name = form.service.trim()
    const { status } = await request('/onboarding/application', {
      method: 'POST',
      invitation: invite,
      body: {
        ...proof.value,
        legalVersion,
        application: {
          ...form,
          service: name,
          website: form.website.trim(),
          daily_estimate: form.daily_estimate === '' ? null : form.daily_estimate,
          commercial_details: form.commercial ? form.commercial_details : undefined,
        },
      },
    })
    // Duplicate detection can match by URL even if a different name was entered.
    if (status === 'pending') submittedName.value = name
    access.value = { ...access.value, status }
  } catch (error) {
    if (invite && error.status === 409 && error.code !== 'LEGAL_VERSION_MISMATCH') await load()
    else message.value = error.retryAfter ? error.message + ' ' + t('請在 {0} 秒後再試。', error.retryAfter) : error.message
  } finally { busy.value = false }
}

onMounted(load)
</script>

<template>
  <main class="public-main partner-page">
    <div v-if="loading" class="lock-card" role="status"><h1>{{ t('正在確認邀請') }}</h1></div>
    <div v-else-if="invite && !access" class="lock-card">
      <span class="feature-icon large"><LockKeyhole :size="25" /></span>
      <h1>{{ t('開發者申請') }}</h1>
      <p>{{ message }}</p>
      <a class="completion-link text-link" href="/apply">{{ t('開啟公開申請表') }} <ArrowRight :size="16" /></a>
    </div>
    <div v-else-if="completed" class="lock-card" role="status">
      <span class="feature-icon large mint"><FileCheck2 :size="27" /></span>
      <h1>{{ completed.title }}</h1>
      <p>{{ completed.detail }}</p>
      <ApplicationNameNotice v-if="completed.support || ['pending', 'already_pending'].includes(access.status)" :name="submittedName">{{ t('請保留原申請的收件確認信。') }}</ApplicationNameNotice>
      <p v-if="completed.support"><a class="text-link" :href="recoveryPath">{{ t(recoveryTitle) }}</a></p>
      <a class="completion-link text-link" href="/">{{ t('返回 BottleNeko 開發者平台') }} <ArrowRight :size="16" /></a>
    </div>
    <div v-else class="apply-layout">
      <aside class="apply-intro">
        <h1>{{ t('開發者申請') }}</h1>
        <p><Message text="管理員核准後，你會收到 token 領取信。{0}寄件人為 bottleneko2021@gmail.com。"><br></Message></p>
        <p v-if="invite" class="invite-note"><Message text="這份邀請可提交一次，有效至 {0}（台灣時間）。">{{ dateTime(access.expires_at) }}</Message></p>
        <p class="apply-recovery"><Message text="已開通但遺失 token？{0}"><a class="text-link" :href="recoveryPath">{{ t(recoveryTitle) }} <ArrowRight :size="15" /></a></Message></p>
        <section class="collection" aria-labelledby="collection-notice">
          <h2 id="collection-notice"><ShieldCheck :size="18" /> {{ t('個人資料蒐集告知') }}</h2>
          <p>{{ t('貓罐子會使用你的聯絡資料、應用資訊與預計用途來驗證信箱、審核申請、寄送通知及管理 API 授權。') }}</p>
          <dl>
            <div><dt>{{ t('待審') }}</dt><dd>{{ t('自申請日起保留 90 天') }}</dd></div>
            <div><dt>{{ t('駁回或撤回') }}</dt><dd>{{ t('自結案日起保留 90 天') }}</dd></div>
            <div><dt>{{ t('已核准') }}</dt><dd>{{ t('自串接結束日起保留 1 年') }}</dd></div>
          </dl>
          <a class="text-link" :href="legalPath + 'privacy'" target="_blank" rel="noopener noreferrer">{{ t('查看完整個資告知及隱私權政策') }} <ArrowUpRight :size="15" /></a>
        </section>
      </aside>

      <div class="surface apply-form">
        <form id="developer-application" @submit.prevent="submit">
          <section>
            <h2>{{ t('開發者資料') }}</h2>
            <div class="field-pair">
              <label>{{ t('開發者或組織') }}<input v-model="form.partner" autocomplete="organization" maxlength="120" required /></label>
              <label>{{ t('聯絡人') }}<input v-model="form.contact_name" autocomplete="name" maxlength="80" required /></label>
            </div>
          </section>
          <section>
            <h2>{{ t('應用資訊') }}</h2>
            <div>
              <label>{{ t('應用名稱') }}<input v-model="form.service" aria-describedby="application-name-help" :placeholder="t('例如 店面牌組匯入')" maxlength="80" required :readonly="busy" /></label>
              <p id="application-name-help" class="hint"><Message text="{0}請保存名稱，換發 token 時會用到。啟用貓罐子登入後，名稱會顯示在授權頁。"><strong>{{ t('送出後無法更名。') }}</strong></Message></p>
            </div>
            <div class="field-pair">
              <label>{{ t('應用網址') }} <small>{{ t('選填') }}</small><input v-model="form.website" type="url" placeholder="https://example.com" maxlength="250" /></label>
              <label>{{ t('預估每日查詢量') }} <small>{{ t('選填') }}</small><input v-model.number="form.daily_estimate" type="number" min="1" max="1000000" :placeholder="t('例如 100')" /></label>
            </div>
            <label>{{ t('預計用途') }}<textarea v-model="form.purpose" :placeholder="t('請說明何時呼叫 API，以及如何使用取得的資料。')" maxlength="500" rows="3" required /></label>
            <div class="commercial">
              <label class="check-row"><input v-model="form.commercial" type="checkbox" aria-describedby="commercial-help" /> {{ t('申請商用授權') }}</label>
              <p id="commercial-help" class="hint">{{ t('商品比對、導購及收費服務等商業用途須申請商用授權。貓罐子逐案書面核准後，核准範圍內可使用公開牌組 API 的全部格式。') }}</p>
              <label v-if="form.commercial">
                {{ t('商用與資料使用說明') }}
                <span class="hint">{{ t('說明商業模式、呼叫 API 的時機、資料是否對外展示或交給第三方，以及保存期限。') }}</span>
                <textarea v-model.trim="form.commercial_details" maxlength="1000" rows="4" required />
              </label>
            </div>
          </section>
        </form>
        <!-- Keep the reset anti-bot challenge out of native form validation after sending a code. -->
        <EmailVerification v-model:email="form.contact_email" v-model:proof="proof" v-model:sending="sending" form-id="developer-application" :invitation="invite" :busy="busy" />
        <footer>
          <label class="check-row consent">
            <input v-model="accepted" form="developer-application" type="checkbox" required />
            <span><Message text="我同意{0}及{1}，並已閱讀{2}。"><a :href="legalPath + 'terms'" target="_blank" rel="noopener noreferrer">{{ t('服務條款') }}</a><a :href="legalPath + 'api-usage'" target="_blank" rel="noopener noreferrer">{{ t('API 使用規範') }}</a><a :href="legalPath + 'privacy'" target="_blank" rel="noopener noreferrer">{{ t('隱私權政策與個資蒐集告知') }}</a></Message></span>
          </label>
          <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
          <p v-if="form.service.trim()" class="name-review"><Message text="請確認應用名稱「{0}」，送出後無法更名。"><bdi>{{ form.service.trim() }}</bdi></Message></p>
          <button class="button primary" form="developer-application" type="submit" :disabled="busy || sending || !accepted || !proof || !form.service.trim()">{{ busy ? t('送出中…') : t('驗證並提交申請') }} <ArrowRight :size="16" /></button>
        </footer>
      </div>
    </div>
  </main>
</template>

<style scoped>
.apply-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.9fr);
  align-items: start;
  gap: clamp(32px, 6vw, 80px);
  max-width: 1060px;
  margin-inline: auto;
}
.apply-intro { overflow-wrap: anywhere; line-height: 1.75; }
.apply-intro h1 { font-size: clamp(30px, 3.2vw, 40px); letter-spacing: -.04em; margin-bottom: 12px; }
.apply-intro > p { font-size: 15px; }
.apply-intro .apply-recovery { margin-top: 12px; font-size: 14px; }
.invite-note { margin-top: 12px; color: var(--accent-dark); }
.collection { margin-top: 28px; padding-top: 24px; border-top: 1px solid var(--line); font-size: 13px; }
.collection h2 { display: flex; align-items: center; gap: 7px; margin-bottom: 10px; font-size: 15px; }
.collection dl { display: grid; gap: 4px; margin-block: 12px; color: var(--muted); }
.collection dl div { display: grid; grid-template-columns: 6.4em 1fr; }
.collection dt { font-weight: 600; }
.apply-form {
  --space: clamp(20px, 2.5vw, 32px);
  padding: var(--space);
  counter-reset: step;
  box-shadow: var(--shadow);
}
.apply-form section, .apply-form footer {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
  margin: 0;
}
.apply-form section + section, .apply-form > :not(:first-child) { margin-top: var(--space); border-top: 1px solid var(--line); padding-top: var(--space); }
.apply-form :deep(h2) { display: flex; gap: 10px; align-items: center; font-size: 19px; }
.apply-form :deep(h2)::before {
  counter-increment: step;
  content: counter(step) / "";
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: var(--accent-dark);
  background: var(--accent-light);
  font-size: 14px;
}
.field-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
.apply-form label { display: block; font-weight: 600; }
.apply-form small { margin-left: 4px; color: var(--muted); font-size: 12px; font-weight: 400; }
.apply-form :deep(input:not([type=checkbox])), .apply-form textarea { display: block; font-weight: 400; min-height: 44px; }
.apply-form label > :is(input:not([type=checkbox]), textarea) { margin-top: 7px; }
.hint { display: block; margin-top: 7px; font-size: 13px; font-weight: 400; color: var(--muted); }
.hint strong { color: var(--accent-dark); }
.apply-form .check-row { display: flex; align-items: flex-start; gap: 9px; cursor: pointer; }
.check-row input { flex: none; margin: 3px 0; }
.commercial > .hint { margin: 4px 0 0 26px; }
.commercial > label:not(:first-child) { margin-top: 14px; }
.apply-form .consent { font-weight: 400; line-height: 1.8; }
.consent a { color: var(--accent-dark); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
.name-review { overflow-wrap: anywhere; font-size: 13px; }
.name-review bdi { white-space: pre-wrap; color: var(--accent-dark); font-weight: 650; }
.apply-form .primary { justify-self: end; min-height: 44px; }
.apply-form :deep(.button:disabled) { cursor: not-allowed; }
@media (min-width: 901px) and (min-height: 650px) {
  .apply-intro { position: sticky; top: calc(var(--header-offset) + 20px); }
}
@media (max-width: 900px) {
  .apply-layout { grid-template-columns: minmax(0, 1fr); max-width: 660px; gap: 20px; }
  .apply-intro > p { font-size: 14px; }
  .collection { margin-top: 14px; padding-top: 14px; }
  .collection h2 { margin-bottom: 5px; }
  .collection dl { gap: 0; margin-block: 6px; }
}
@media (max-width: 560px) {
  .apply-form { padding-inline: 16px; }
  .field-pair { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .apply-form :deep(input:not([type=checkbox])), .apply-form textarea { font-size: 16px; }
  .apply-form .primary { width: 100%; }
}
</style>
