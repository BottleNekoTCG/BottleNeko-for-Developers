<script setup>
import { t } from './i18n.js'
import { computed, ref, watch } from 'vue'
import { Check, Copy } from '@lucide/vue'
import { copyText } from './client.js'

const props = defineProps({
  examples: { type: Object, required: true },
  label: String,
})
const selected = ref('')
const language = computed(() => Object.hasOwn(props.examples, selected.value) ? selected.value : Object.keys(props.examples)[0])
const code = computed(() => props.examples[language.value])
const copied = ref(false)
const error = ref('')
watch(code, () => { copied.value = false; error.value = '' })
async function copy() {
  try {
    await copyText(code.value)
    copied.value = true
  } catch (e) { error.value = e.message }
}
</script>

<template>
  <div class="code-block response-code guide-code">
    <div>
      <div class="languages">
        <span v-if="Object.keys(examples).length === 1">{{ language }}</span>
        <template v-else>
          <button v-for="name of Object.keys(examples)" :key="name" type="button"
            :aria-pressed="language === name" @click="selected = name">{{ name }}</button>
        </template>
      </div>
      <button class="icon-button" type="button" :aria-label="t('複製 ') + (label || language) + t(' 範例')" @click="copy">
        <Check v-if="copied" :size="16" /><Copy v-else :size="16" />
        <span aria-live="polite">{{ copied ? t('已複製') : t('複製') }}</span>
      </button>
    </div>
    <pre tabindex="0" :aria-label="(label || language) + t(' 範例內容')">{{ code }}</pre>
  </div>
  <p v-if="error" class="feedback error" role="alert">{{ error }}</p>
</template>

<style scoped>
.guide-code > div { padding: 0 8px 0 14px; gap: 6px; }
.languages { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.languages button { background: none; color: inherit; padding: 12px 0 10px; border: 0; border-bottom: 2px solid transparent; }
.languages button[aria-pressed=true] { color: white; border-color: #b599ff; }
.icon-button { gap: 6px; min-height: 42px; white-space: nowrap; }
@media (max-width: 480px) {
  .languages { gap: 9px; }
  .icon-button span { display: none; }
}
</style>
