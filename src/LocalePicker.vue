<script setup>
import { Globe } from '@lucide/vue'
import { languages } from '../shared/i18n.mjs'
import { locale, setLocale, t } from './i18n.js'
</script>

<template>
  <label class="locale-picker" :title="languages[locale]">
    <Globe :size="18" aria-hidden="true" />
    <span aria-hidden="true">{{ locale === 'zh-Hant' ? '繁中' : locale.toUpperCase() }}</span>
    <select :value="locale" :aria-label="t('語言')" @change="setLocale($event.target.value)">
      <option v-for="(name, id) in languages" :key="id" :lang="id" :value="id">{{ name }}</option>
    </select>
  </label>
</template>

<style scoped>
.locale-picker { position:relative; display:inline-flex; flex:none; align-items:center; justify-content:center; min-width:44px; min-height:44px; gap:5px; color:#55456d; font-size:13px; font-weight:650; border-radius:8px; }
.locale-picker:hover { background:var(--accent-light); }
.locale-picker:focus-within { outline:3px solid #9975e5; }
select { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; font-size:16px; }
@media (max-width: 374px), (min-width: 768px) and (max-width: 940px) { .locale-picker span { display:none; } }
</style>
