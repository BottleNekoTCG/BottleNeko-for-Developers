<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ClipboardList, Mail, Search, X } from '@lucide/vue'
import AdminList from './AdminList.vue'
import { dateTime, normalizedSearch, number, request } from './client.js'
import { applicationMailbox, applicationWebsite } from '../shared/application-identity.mjs'

const props = defineProps({ revision: Number })
const emit = defineEmits(['approve', 'session-expired'])
const statuses = { pending: '待審核', invited: '等候填寫', approved: '已核准', rejected: '已駁回', withdrawn: '已撤回', revoked: '邀請已撤銷', expired: '邀請已過期' }
const decisions = { reject: '駁回', withdraw: '撤回結案', 'revoke-invitation': '撤銷邀請', reissue: '換發並寄送' }
const mailStatuses = { queued: '待寄送', retrying: '等候重試', failed: '寄送失敗', sending: '寄送中', sent: '已寄出', claimed: '已領取', expired: '連結已過期' }
const submissionMailLabels = { applicant: '申請人收件確認', owner: '管理員送件通知' }
const canSendMail = (row) => ['queued', 'failed', 'expired'].includes(row?.delivery_status)
const canReissue = (row) => row.delivery_status === 'claimed' && row.token_status === 'active' && row.email_verified_at != null
const applications = ref([])
const search = ref('')
const filter = ref('')
const page = ref(1)
const pageSize = 20
const loading = ref(true)
const busy = ref(false)
const errorMessage = ref('')
const modalError = ref('')
const mail = ref(null)
const mailDialog = ref(null)
const mailOpen = ref(false)
const appPassword = ref('')
const mailVerifying = ref(false)
const mailChecking = ref(false)
const mailCheck = ref(null)
const reviewDialog = ref(null)
const review = ref(null)
const confirmation = ref(null)
const searchTerm = computed(() => normalizedSearch(search.value))
const hasFilters = computed(() => Boolean(searchTerm.value || filter.value))
const pendingCount = computed(() => applications.value.filter(({ status }) => status === 'pending').length)
const filtered = computed(() => applications.value.filter(({ status, invited_partner, submission }) => {
  if (filter.value && status !== filter.value) return false
  return !searchTerm.value || [invited_partner, submission?.partner, submission?.service, submission?.contact_email, submission?.website]
    .some((field) => field && normalizedSearch(field).includes(searchTerm.value))
}))
const relatedApplications = computed(() => {
  const current = review.value
  if (current?.status !== 'pending') return []
  const mailbox = applicationMailbox(current.submission.contact_email)
  const website = applicationWebsite(current.submission.website)
  return applications.value.filter((row) => row.id !== current.id && row.submission
    && (mailbox === applicationMailbox(row.submission.contact_email)
      || (website && website === applicationWebsite(row.submission.website))))
})
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)))
const rows = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch([search, filter], () => { page.value = 1 })
watch(pageCount, (pages) => { page.value = Math.min(page.value, pages) })
watch(() => props.revision, refresh)
defineExpose({ loading, refresh, openMailSettings })

function clearFilters() {
  search.value = ''
  filter.value = ''
  page.value = 1
}

async function refresh() {
  loading.value = true
  errorMessage.value = ''
  try {
    const result = await request('/manage/applications')
    applications.value = result.applications
    mail.value = result.mail
  }
  catch (error) { errorMessage.value = error.message }
  finally { loading.value = false }
}

async function openMailSettings() {
  mailCheck.value = null
  mailOpen.value = true
  await nextTick()
  mailDialog.value?.showModal()
}

function closeMailSettings() {
  appPassword.value = ''
  mailOpen.value = false
}

async function saveMailSettings() {
  mailVerifying.value = true
  mailCheck.value = null
  try {
    mail.value = await request('/manage/applications/mail', { method: 'PUT', body: { appPassword: appPassword.value } })
    closeMailSettings()
  } catch (error) {
    if (error.status === 401) emit('session-expired', error.message)
    else mailCheck.value = { error: true, message: error.message }
  } finally { mailVerifying.value = false }
}

async function checkMailSettings() {
  mailChecking.value = true
  mailCheck.value = null
  try {
    await request('/manage/applications/mail/check', { method: 'POST' })
    mailCheck.value = { message: 'Gmail 連線與寄件帳號驗證成功。' }
  } catch (error) { mailCheck.value = { error: true, message: error.message } }
  finally { mailChecking.value = false }
}

async function sendNotice(reissue = false) {
  const id = review.value.id
  busy.value = true
  modalError.value = ''
  try {
    const action = reissue ? 'reissue' : 'email'
    const body = reissue ? { tokenId: review.value.issued_token_id } : undefined
    const result = await request(`/manage/applications/${id}/${action}`, { method: 'POST', body })
    confirmation.value = null
    await refresh()
    review.value = applications.value.find((row) => row.id === id) ?? review.value
    if (result.delivery === 'failed') modalError.value = 'Gmail 未確認寄送。請檢查寄信設定後再試。'
  } catch (error) { modalError.value = error.message }
  finally { busy.value = false }
}

async function openReview(row) {
  modalError.value = ''
  confirmation.value = null
  review.value = row
  await nextTick()
  reviewDialog.value.showModal()
}

function approve(row) {
  review.value = null
  emit('approve', row)
}

async function decide() {
  if (!confirmation.value) return
  if (confirmation.value === 'reissue') return sendNotice(true)
  busy.value = true
  modalError.value = ''
  try {
    await request(`/manage/applications/${review.value.id}/${confirmation.value}`, { method: 'POST' })
    review.value = null
    await refresh()
  } catch (error) {
    modalError.value = error.message
    await refresh()
  } finally { busy.value = false }
}

onMounted(refresh)
</script>

<template>
  <AdminList
    title="申請與審核"
    filter-label="篩選開發者申請"
    pagination-label="開發者申請分頁"
    :filtered="hasFilters"
    :loading="loading"
    :page="page"
    :page-count="pageCount"
    :has-next="page < pageCount"
    @clear="clearFilters"
    @previous="page -= 1"
    @next="page += 1"
  >
    <template #summary>
      <p aria-live="polite" :aria-busy="loading">{{ hasFilters ? '符合 ' + number(filtered.length) + ' / ' : '' }}{{ number(applications.length) }} 筆 · {{ number(pendingCount) }} 筆待審核</p>
    </template>
    <p v-if="mail && !mail.configured" class="applications-feedback">Gmail 尚未設定。核准通知會先保留為待寄送，完成設定後可從申請明細寄出。</p>
    <template #filters>
      <label>搜尋申請
        <span class="field-with-icon">
          <Search :size="17" aria-hidden="true" />
          <input v-model="search" type="search" placeholder="名稱、聯絡信箱或網址" autocomplete="off" spellcheck="false" />
        </span>
      </label>
      <label>狀態
        <select v-model="filter"><option value="">所有狀態</option><option v-for="(label, key) in statuses" :key="key" :value="key">{{ label }}</option></select>
      </label>
    </template>
    <p v-if="errorMessage" class="feedback error applications-feedback" role="alert">{{ errorMessage }}</p>
    <div v-if="loading && !applications.length" class="empty" role="status">正在載入開發者申請…</div>
    <div v-else-if="!rows.length" class="empty">
      <span class="feature-icon"><ClipboardList :size="22" /></span>
      <strong>{{ hasFilters ? '尚無符合條件的申請' : '尚無開發者申請' }}</strong>
      <p v-if="!hasFilters">開發者提交公開申請後，資料會顯示在這裡。</p>
    </div>
    <div v-else class="table-scroll" :aria-busy="loading"><table class="data-table card-table" role="table">
      <thead><tr><th>開發者與應用</th><th>狀態</th><th>通知信</th><th>建立時間</th><th>提交時間</th><th>操作</th></tr></thead>
      <tbody role="rowgroup"><tr v-for="row in rows" :key="row.id" role="row">
        <td role="cell" class="list-identity"><strong>{{ row.submission?.partner ?? row.invited_partner }}</strong><small v-if="row.submission">{{ row.submission.service }} · {{ row.email_verified_at ? 'Email 已驗證' : 'Email 未驗證' }}</small></td>
        <td role="cell" data-label="狀態"><span class="pill" :class="row.status === 'approved' ? 'good' : row.status === 'pending' ? 'warning' : 'neutral'"><span></span>{{ statuses[row.status] }}</span><small v-if="row.token_prefix"><code>{{ row.token_prefix }}…</code></small></td>
        <td role="cell" data-label="通知信">{{ mailStatuses[row.delivery_status] || '—' }}</td>
        <td role="cell" data-label="建立時間">{{ dateTime(row.created_at) }}</td><td role="cell" data-label="提交時間">{{ dateTime(row.submitted_at) }}</td>
        <td role="cell" class="card-actions"><button class="button subtle" @click="openReview(row)">{{ row.status === 'pending' ? '審核' : '查看' }}</button></td>
      </tr></tbody>
    </table></div>

    <dialog v-if="mailOpen" ref="mailDialog" class="modal compact" aria-labelledby="mail-heading" @cancel.prevent="!mailVerifying && closeMailSettings()">
      <header class="modal-header"><span class="feature-icon"><Mail :size="22" /></span><button class="icon-button" aria-label="關閉寄信設定" :disabled="mailVerifying" @click="closeMailSettings"><X :size="21" /></button></header>
      <h2 id="mail-heading">Gmail 寄信設定</h2>
      <p>{{ mail?.sender }}{{ mail?.configured ? ' · 已設定' : ' · 尚未設定' }}</p>
      <button v-if="mail?.configured" class="button secondary article-actions" :disabled="mailChecking || mailVerifying" @click="checkMailSettings">{{ mailChecking ? '檢查中…' : '檢查 Gmail 連線' }}</button>
      <p v-if="mailCheck" :class="{ 'feedback error': mailCheck.error }" :role="mailCheck.error ? 'alert' : 'status'">{{ mailCheck.message }}</p>
      <form class="invite-form" @submit.prevent="saveMailSettings">
        <p>在指定的 Google 帳號建立應用程式密碼，再貼到這裡。</p>
        <a class="text-link" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">開啟 Google 應用程式密碼</a>
        <label class="stack article-actions">Gmail 應用程式密碼<input v-model="appPassword" type="password" autocomplete="off" maxlength="24" :disabled="mailVerifying" required /></label>
        <footer class="modal-actions"><button class="button secondary" type="button" :disabled="mailVerifying" @click="closeMailSettings">取消</button><button class="button primary" :disabled="mailVerifying || mailChecking">{{ mailVerifying ? '驗證中…' : '驗證 Gmail 並儲存' }}</button></footer>
      </form>
    </dialog>

    <dialog v-if="review" ref="reviewDialog" class="modal" aria-labelledby="review-heading" @cancel.prevent="!busy && (review = null)">
      <header class="modal-header"><span class="feature-icon"><ClipboardList :size="21" /></span><button class="icon-button" aria-label="關閉審核" :disabled="busy" @click="review = null"><X :size="21" /></button></header>
      <h2 id="review-heading">{{ review.submission?.partner ?? review.invited_partner }}</h2>
      <p>{{ statuses[review.status] }} · {{ review.submission?.service ?? '開發者邀請' }}</p>
      <p v-if="review.submission" class="name-help">應用名稱由申請人設定，自助換發 token 時會比對此名稱與原聯絡信箱。</p>
      <dl v-if="review.submission" class="application-details">
        <div><dt>聯絡人</dt><dd>{{ review.submission.contact_name }}</dd></div>
        <div><dt>聯絡信箱</dt><dd>{{ review.submission.contact_email }}</dd></div>
        <div><dt>Email 驗證</dt><dd>{{ review.email_verified_at ? dateTime(review.email_verified_at) : '這筆舊申請未經 Email 驗證' }}</dd></div>
        <div><dt>應用網址</dt><dd>{{ review.submission.website || '—' }}</dd></div>
        <div><dt>預估每日查詢量</dt><dd>{{ review.submission.daily_estimate ? number(review.submission.daily_estimate) + ' 次' : '—' }}</dd></div>
        <div><dt>預計用途</dt><dd class="multiline">{{ review.submission.purpose }}</dd></div>
        <div v-if="review.submission.commercial"><dt>商用與資料使用說明</dt><dd class="multiline">{{ review.submission.commercial_details }}</dd></div>
      </dl>
      <dl v-else class="application-details"><div><dt>邀請期限</dt><dd>{{ dateTime(review.expires_at) }}</dd></div></dl>
      <section v-if="relatedApplications.length">
        <p>有使用相同聯絡信箱或應用網址的申請，請先確認是否為同一應用。</p>
        <ul>
          <li v-for="row in relatedApplications" :key="row.id">
            <button type="button" class="button subtle" @click="openReview(row)">{{ row.submission.service }} · {{ statuses[row.status] }} · {{ row.submission.contact_email }}</button>
          </li>
        </ul>
      </section>
      <p v-if="review.token_prefix">已發放 <code>{{ review.token_prefix }}…</code></p>
      <p v-if="review.submission">條款同意紀錄 <span v-if="review.legal_version">{{ review.legal_version }} 版 · {{ dateTime(review.legal_accepted_at) }}</span><span v-else>無版本紀錄</span></p>
      <p v-if="review.commercial">已核准商用</p>
      <p v-for="(delivery, audience) in review.submission_mail" :key="audience">
        {{ submissionMailLabels[audience] }} · {{ mailStatuses[delivery.status] }}<span v-if="delivery.sent_at"> · {{ dateTime(delivery.sent_at) }}</span>
      </p>
      <p v-if="review.delivery_status">token 領取通知 · {{ mailStatuses[review.delivery_status] }}<span v-if="review.email_sent_at"> · {{ dateTime(review.email_sent_at) }}</span></p>
      <p v-if="confirmation === 'reissue'" class="feedback error">請確認已收到原聯絡信箱的補發請求。確認後會立即停用舊 token，並寄出一次性領取連結給 {{ review.submission.contact_email }}。新 token 沿用原權限、期限與配額。</p>
      <p v-else-if="confirmation" class="feedback error">{{ confirmation === 'withdraw' ? '請確認已收到申請人的撤回要求。結案後開始計算 90 天保存期限。' : '確定要' + decisions[confirmation] + '？' }}</p>
      <p v-if="modalError" class="feedback error" role="alert">{{ modalError }}</p>
      <footer class="modal-actions">
        <template v-if="confirmation"><button class="button secondary" :disabled="busy" @click="confirmation = null">取消</button><button class="button danger" :disabled="busy" @click="decide">確認{{ decisions[confirmation] }}</button></template>
        <template v-else-if="review.status === 'pending'"><button class="button secondary" @click="confirmation = 'withdraw'">撤回結案</button><button class="button secondary" @click="confirmation = 'reject'">駁回</button><button class="button primary" @click="approve(review)">核准並設定 token</button></template>
        <button v-else-if="review.status === 'invited'" class="button secondary" @click="confirmation = 'revoke-invitation'">撤銷邀請</button>
        <template v-else-if="canReissue(review)"><button class="button secondary" :disabled="busy" @click="review = null">關閉</button><button class="button primary" :disabled="busy || !mail?.configured" @click="confirmation = 'reissue'">換發並寄送領取連結</button></template>
        <template v-else-if="canSendMail(review)"><button class="button secondary" :disabled="busy" @click="review = null">關閉</button><button class="button primary" :disabled="busy || !mail?.configured" @click="sendNotice()">{{ busy ? '寄送中…' : review.delivery_status === 'queued' ? '寄出通知' : '重寄通知' }}</button></template>
        <button v-else class="button secondary" @click="review = null">關閉</button>
      </footer>
    </dialog>
  </AdminList>
</template>
