<script setup>
import { t } from './i18n.js'
import { ref, watch } from 'vue'
import { Check, Copy, Info } from '@lucide/vue'
import { copyText } from './client.js'
import { recoveryReminder } from '../shared/token-recovery.mjs'

const props = defineProps({ name: String })
const copied = ref(false)
const failed = ref(false)
watch(() => props.name, () => { copied.value = failed.value = false })

async function copyName() {
  try {
    await copyText(props.name)
    failed.value = false
    copied.value = true
  } catch {
    failed.value = true
    copied.value = false
  }
}
</script>

<template>
  <div class="application-name-note">
    <strong><Info :size="16" /> {{ t('請保存應用名稱') }}</strong>
    <div v-if="name" class="name-row">
      <bdi>{{ name }}</bdi>
      <button type="button" class="button secondary" :aria-label="t('複製應用名稱')" @click="copyName">
        <component :is="copied ? Check : Copy" :size="15" />
        <span aria-live="polite">{{ copied ? t('已複製') : t('複製名稱') }}</span>
      </button>
    </div>
    <p v-if="failed" role="alert">{{ t('請選取上方的應用名稱並手動複製。') }}</p>
    <p>{{ t(recoveryReminder) }}<slot /></p>
  </div>
</template>

<style scoped>
.application-name-note {
  margin-top: 14px; padding: 12px 14px; background: #f6f3ff; border: 1px solid #e4daf9;
  border-radius: 10px; color: var(--accent-dark); text-align: left; line-height: 1.65;
}
strong, .name-row { display: flex; gap: 7px; align-items: center; }
.name-row { margin-top: 5px; justify-content: space-between; }
bdi { user-select: all; color: var(--ink); font-size: 16px; font-weight: 650; overflow-wrap: anywhere; white-space: pre-wrap; }
.name-row button { flex: none; font-size: 13px; padding-inline: 9px; }
p { margin-top: 4px; font-size: 13px; color: #544768; }
</style>
