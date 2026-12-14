<script setup>
import { computed, reactive, ref } from 'vue'
import { Check, Clipboard, CodeXml, Play } from '@lucide/vue'
import { operationPath } from '../shared/operation-path.mjs'
import { copyText, request } from './client.js'

const props = defineProps({ operation: { type: Object, required: true }, bearer: { type: String, required: true } })
const emit = defineEmits(['access-failure'])
const values = reactive(Object.fromEntries(
  props.operation.parameters
    .filter(({ schema }) => schema.enum)
    .map((parameter) => [inputId(parameter), parameter.schema.default]),
))
const testing = ref(false)
const copied = ref(false)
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

async function copyExample() {
  message.value = ''
  try {
    await copyText(props.operation.curl)
    copied.value = true
  } catch (error) { message.value = error.message }
}

async function testCall() {
  testing.value = true
  result.value = null
  message.value = ''
  const pathParams = {}
  const query = {}
  for (const parameter of testParameters.value) {
    const value = String(values[inputId(parameter)] ?? '').trim()
    if (parameter.in === 'path') pathParams[parameter.name] = value
    else if (value) query[parameter.name] = value
  }
  try {
    const body = props.operation.body ? { codes: codes.value.split(/[\s,]+/).filter(Boolean) } : undefined
    result.value = await request(operationPath(props.operation.path, pathParams, query), { method: props.operation.method, token: props.bearer, body })
  } catch (error) {
    if ([401, 403].includes(error.status)) emit('access-failure', error)
    else message.value = error.retryAfter ? `${error.message} 請在 ${error.retryAfter} 秒後再試。` : error.message
  } finally { testing.value = false }
}

</script>

<template>
  <section :id="operation.id" class="surface article">
    <div class="endpoint"><span class="method">{{ operation.method }}</span><code>{{ operation.path }}</code></div>
    <h2>{{ operation.name }}</h2><p>{{ operation.description }}</p>

    <div v-if="operation.parameters.length || operation.body" class="table-scroll">
      <table class="data-table parameter-table">
        <thead><tr><th>參數</th><th>位置</th><th>必填</th><th>說明</th></tr></thead>
        <tbody>
          <tr v-for="parameter in operation.parameters" :key="inputId(parameter)"><td><code>{{ parameter.name }}</code></td><td>{{ parameter.in }}</td><td>{{ parameter.required ? '是' : '否' }}</td><td>{{ parameter.description }}</td></tr>
          <tr v-if="operation.body"><td><code>codes</code></td><td>JSON body</td><td>是</td><td>牌組碼字串陣列，1–{{ operation.batchLimit }} 組。</td></tr>
        </tbody>
      </table>
    </div>
    <div class="code-block"><div><span><CodeXml :size="16" /> cURL</span><button class="icon-button" type="button" aria-label="複製 cURL 範例" @click="copyExample"><Check v-if="copied" :size="16" /><Clipboard v-else :size="16" /></button></div><pre>{{ operation.curl }}</pre></div>
    <details class="operation-details">
      <summary>回應範例</summary>
      <div class="code-block response-code"><div><span>{{ typeof sample === 'string' ? 'TXT' : 'JSON' }}</span><span>200 OK</span></div><pre tabindex="0" aria-label="回應範例內容">{{ printable(sample) }}</pre></div>
    </details>
    <details class="operation-details">
      <summary>狀態碼</summary>
      <div class="table-scroll"><table class="data-table"><thead><tr><th>HTTP</th><th>代碼</th><th>說明</th></tr></thead><tbody><tr v-for="entry in operation.responses" :key="entry.code"><td>{{ entry.code }}</td><td><code>{{ entry.label }}</code></td><td>{{ entry.description }}</td></tr></tbody></table></div>
    </details>
    <form class="try-form" @submit.prevent="testCall">
      <fieldset class="try-fields">
        <legend>測試呼叫 <small>{{ operation.charged ? '計入此 token 的牌組查詢配額' : '免扣牌組查詢配額' }}</small></legend>
        <label v-if="operation.body" class="stack">牌組碼<textarea v-model="codes" rows="2" :placeholder="operation.body.codes[0]" required /><small>每行一組，也可用逗號分隔。</small></label>
        <div v-if="testParameters.length" class="try-grid">
          <label v-for="parameter in testParameters" :key="inputId(parameter)" :for="inputId(parameter)">
            {{ parameter.name }}<small v-if="!parameter.required">選填</small>
            <select v-if="parameter.schema.enum || parameter.schema.type === 'boolean'" :id="inputId(parameter)" v-model="values[inputId(parameter)]">
              <option v-if="!parameter.schema.enum" :value="undefined">否</option>
              <option v-for="choice in (parameter.schema.enum ?? ['true'])" :key="choice" :value="choice">{{ choice === 'true' ? '是' : choice }}</option>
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
        <small v-if="formatParam?.schema.enum.includes('txt')" class="try-hint"><code>group</code>、<code>en</code>、<code>rare</code> 僅於 <code>format=txt</code> 時生效。</small>
        <button class="button primary" :disabled="testing"><Play :size="15" /> {{ testing ? '呼叫中…' : '送出要求' }}</button>
      </fieldset>
    </form>
    <p v-if="message" class="feedback error" role="alert">{{ message }}</p>
    <div v-if="result !== null" class="code-block response-code">
      <div><span>實際回應</span><span>200 OK</span></div>
      <pre tabindex="0" aria-label="實際回應內容">{{ displayResult }}</pre>
    </div>
  </section>
</template>
