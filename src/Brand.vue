<script setup>
import { t } from './i18n.js'
import icon from './assets/bottleneko-developers-icon.png'
</script>

<template>
  <a class="brand" href="/" :aria-label="t('BottleNeko 開發者平台首頁')">
    <img class="brand-icon" :src="icon" alt="" width="56" height="56" />
    <span>BottleNeko <small>Developers</small></span>
  </a>
</template>
