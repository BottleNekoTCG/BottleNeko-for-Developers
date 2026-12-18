<script setup>
import { t, Message } from './i18n.js'
import { computed, reactive, ref, watch } from 'vue'
import { Play } from '@lucide/vue'
import { operationPath } from '../shared/operation-path.mjs'
import GuideCode from './GuideCode.vue'
import { requestExamples } from './request-examples.js'
import { request } from './client.js'

const props = defineProps({ origin: { type: String, required: true }, operation: { type: Object, required: true }, bearer: { type: String, required: true } })
const emit = defineEmits(['access-failure', 'usage-change'])
const values = reactive(Object.fromEntries(
  props.operation.parameters
    .filter(({ schema }) => schema.enum)
    .map((parameter) => [inputId(parameter), parameter.schema.default]),
))
const testing = ref(false)
const message = ref('')
const result = ref(null)
const codes = ref('')
const printable = (value) => typeof value === 'string' ? value : JSON.stringify(value, null, 2)
const displayResult = computed(() => printable(result.value))
const formatParam = computed(() => props.operation.parameters.find(({ name }) => name === 'format'))
const selectedFormat = computed(() => formatParam.value && (values[inputId(formatParam.value)] || formatParam.value.schema.default))
const sample = computed(() => ({
  txt: props.operation.txtSample, card: props.operation.cardSample,
}[selectedFormat.value] ?? props.operation.sample))
const txtOptions = new Set(['group', 'en', 'rare'])
const testParameters = computed(() => props.operation.parameters.filter(({ name }) => selectedFormat.value === 'txt' || !txtOptions.has(name)))

function inputId(parameter) {
  return props.operation.id + '-' + parameter.in + '-' + parameter.name
}

const inputs = computed(() => {
  const params = {}
  const query = {}
  for (const parameter of testParameters.value) {
    const value = String(values[inputId(parameter)] ?? '').trim()
    if (parameter.in === 'path') params[parameter.name] = value
    else if (value) query[parameter.name] = value
  }
  const batch = props.operation.body
  const list = batch ? codes.value.split(/[\s,]+/).filter(Boolean) : [params.code]
  const missing = props.operation.charged && !list[0]
  const invalid = props.operation.charged && !missing && (
    list.length > (props.operation.batchLimit ?? 1) || list.some(code => !/^[A-Za-z0-9_-]{1,100}$/.test(code))
  )
  const placeholder = batch ? batch.codes[0] : props.operation.parameters.find(p => p.name === 'code')?.example
  const safe = missing || invalid ? [placeholder] : list
  return {
    path: operationPath(props.operation.path, { code: safe[0] }, query),
    body: batch ? { codes: safe } : undefined,
    invalid, missing,
  }
})
const examples = computed(() => requestExamples(props.origin + inputs.value.path, inputs.value.body))
watch(inputs, () => { result.value = null; message.value = '' })

async function testCall() {
  const input = inputs.value
  if (input.invalid || input.missing || testing.value) return
  testing.value = true
  result.value = null
  message.value = ''
  try {
    const response = await request(input.path, { method: props.operation.method, token: props.bearer, body: input.body })
    if (inputs.value === input) result.value = response
  } catch (error) {
    if ([401, 403].includes(error.status)) emit('access-failure', error)
    else if (inputs.value === input) message.value = error.retryAfter ? error.message + ' ' + t('請在 {0} 秒後再試。', error.retryAfter) : error.message
  } finally {
    testing.value = false
    if (props.operation.charged) emit('usage-change')
  }
}

</script>

<template>
  <section :id="operation.id">
    <div class="endpoint"><span class="method" :class="{ post: operation.method === 'POST' }">{{ operation.method }}</span><code>{{ operation.path }}</code></div>
    <h2>{{ t(operation.name) }}</h2>

    <p v-if="operation.body"><Message text="先輸入 1–{0} 組代碼。結果按輸入順序排列，重複的代碼也會重複扣除配額。HTTP 200 代表批次已處理，仍須逐筆檢查 {1}。成功項目讀取 {2} 或 {3}，失敗項目讀取 {4}。">{{ operation.batchLimit }}<code>status</code><code>deck</code><code>txt</code><code>error.code</code></Message></p>
    <p v-else-if="operation.charged"><Message text="從主站公開牌組網址取出 {0} 後的代碼。私人、下架、刪除或不存在的牌組都回傳 404。"><code>/ws/deck/</code></Message></p>
    <p v-else><Message text="{0}檢查 {1} 和 {2}，用 {3} 決定還能查幾次，用 {4} 顯示下一次重置時間。">{{ t(operation.description) }}<code>limits.perMinute</code><code>limits.perDay</code><code>remaining</code><code>resetsAt</code></Message></p>
    <p v-if="operation.charged" class="guide-note"><Message text="只需要卡號和張數，選 {0}。需要牌組描述、作者和卡片效果，選 {1}。要主站的卡片 TXT，選 {2}。"><code>card</code><code>json</code><code>txt</code></Message></p>
    <form class="try-form" @submit.prevent="testCall">
      <fieldset class="try-fields" :disabled="testing">
        <legend>{{ t('測試呼叫') }} <small>{{ operation.charged ? t('計入此 token 的牌組查詢配額') : t('免扣牌組查詢配額') }}</small></legend>
        <label v-if="operation.body" class="stack">{{ t('牌組碼') }}<textarea v-model="codes" rows="2" :placeholder="operation.body.codes[0]" required /><small>{{ t('每行一組，也可用逗號分隔。') }}</small></label>
        <div v-if="testParameters.length" class="try-grid">
          <label v-for="parameter in testParameters" :key="inputId(parameter)" :for="inputId(parameter)">
            {{ parameter.name }}<small v-if="!parameter.required">{{ t('選填') }}</small>
            <select v-if="parameter.schema.enum || parameter.schema.type === 'boolean'" :id="inputId(parameter)" v-model="values[inputId(parameter)]">
              <option v-if="!parameter.schema.enum" :value="undefined">{{ t('否') }}</option>
              <option v-for="choice in (parameter.schema.enum ?? ['true'])" :key="choice" :value="choice">{{ choice === 'true' ? t('是') : choice }}</option>
            </select>
            <input v-else
              :id="inputId(parameter)"
              v-model="values[inputId(parameter)]"
              :type="parameter.schema.type === 'integer' ? 'number' : 'text'"
              :min="parameter.schema.minimum"
              :max="parameter.schema.maximum"
              :placeholder="parameter.example === undefined ? undefined : String(parameter.example)"
              :maxlength="parameter.schema.maxLength"
              :required="parameter.required"
              autocomplete="off"
            />
          </label>
        </div>
        <small v-if="formatParam?.schema.enum.includes('txt')" class="try-hint"><Message text="{0}、{1}、{2} 僅於 {3} 時生效。"><code>group</code><code>en</code><code>rare</code><code>format=txt</code></Message></small>
        <p v-if="inputs.invalid" class="feedback error" role="alert">{{ t('請只填代碼，限 1–100 個英數字、底線或連字號。') }}{{ operation.body ? t('一次最多 ') + operation.batchLimit + t(' 組。') : '' }}</p>
        <button class="button primary" :disabled="testing || inputs.invalid || inputs.missing"><Play :size="15" /> {{ testing ? t('呼叫中…') : t('送出要求') }}</button>
      </fieldset>
    </form>
    <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
    <div v-if="result !== null" class="code-block response-code">
      <div><span>{{ t('實際回應') }}</span><span>200 OK</span></div>
      <pre tabindex="0" :aria-label="t('實際回應內容')">{{ displayResult }}</pre>
    </div>
    <h3>{{ t('在後端呼叫') }}</h3>
    <p>{{ t('先') }}<a class="text-link" href="#auth">{{ t('設定環境變數') }}</a>{{ t('。') }}<template v-if="operation.charged">{{ t('請在上方填入有效的牌組碼，範例會同步更新。') }}</template>{{ t('複製程式碼不會送出要求。') }}</p>
    <p v-if="inputs.invalid">{{ t('請先修正牌組碼，再複製範例。') }}</p>
    <GuideCode v-else :examples="examples" />
    <h3 v-if="operation.charged">{{ t('參數與回應') }}</h3>
    <p v-if="operation.charged">{{ t('預設格式為') }} <code>json</code>{{ t('。') }}<code>card</code> {{ t('依完整卡號合併張數。') }}{{ operation.body ? t('批次一律回傳 JSON 陣列，即使選用 txt 也請解析各筆的 txt 欄位。') : t('單筆 txt 回傳純文字，其他格式請解析 JSON。') }}</p>
    <div v-if="operation.parameters.length || operation.body" class="table-scroll">
      <table class="data-table card-table parameter-table">
        <thead><tr><th>{{ t('參數') }}</th><th>{{ t('位置') }}</th><th>{{ t('必填') }}</th><th>{{ t('說明') }}</th></tr></thead>
        <tbody>
          <tr v-for="parameter in operation.parameters" :key="inputId(parameter)">
            <td class="list-identity"><code>{{ parameter.name }}</code></td>
            <td :data-label="t('位置')">{{ parameter.in }}</td>
            <td :data-label="t('必填')">{{ parameter.required ? t('是') : t('否') }}</td>
            <td class="card-wide">{{ t(parameter.description) }}</td>
          </tr>
          <tr v-if="operation.body">
            <td class="list-identity"><code>codes</code></td>
            <td :data-label="t('位置')">JSON body</td>
            <td :data-label="t('必填')">{{ t('是') }}</td>
            <td class="card-wide"><Message text="牌組碼字串陣列，1–{0} 組。">{{ operation.batchLimit }}</Message></td>
          </tr>
        </tbody>
      </table>
    </div>
    <details class="operation-details">
      <summary>{{ t('回應範例') }}</summary>
      <div class="code-block response-code"><div><span>{{ typeof sample === 'string' ? 'TXT' : 'JSON' }}</span><span>200 OK</span></div><pre tabindex="0" :aria-label="t('回應範例內容')">{{ printable(sample) }}</pre></div>
    </details>
    <details class="operation-details">
      <summary>{{ t('狀態碼') }}</summary>
      <div class="table-scroll">
        <table class="data-table card-table">
          <thead><tr><th>HTTP</th><th>{{ t('代碼') }}</th><th>{{ t('說明') }}</th></tr></thead>
          <tbody>
            <tr v-for="entry in operation.responses" :key="entry.code">
              <td data-label="HTTP">{{ entry.code }}</td>
              <td :data-label="t('代碼')"><code>{{ t(entry.label) }}</code></td>
              <td class="card-wide">{{ t(entry.description) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
    <p v-if="operation.charged"><Message text="查詢失敗時請看{0}。若要讀取登入者的私人牌組摘要，請改用{1}。"><a class="text-link" href="#errors">{{ t('錯誤排查') }}</a><a class="text-link" href="#my-decks">{{ t('我的牌組列表') }}</a></Message></p>
  </section>
</template>
