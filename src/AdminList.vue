<script setup>
import { t, Message } from './i18n.js'
import { number } from './client.js'

defineProps({
  title: { type: String, required: true },
  filterLabel: { type: String, required: true },
  paginationLabel: { type: String, required: true },
  filtered: Boolean,
  loading: Boolean,
  page: { type: Number, required: true },
  pageCount: Number,
  hasNext: Boolean,
})
defineEmits(['clear', 'previous', 'next'])
</script>

<template>
  <section class="surface panel admin-list">
    <header>
      <div>
        <h2>{{ title }}</h2>
        <slot name="summary" />
      </div>
    </header>
    <div class="admin-filters" role="group" :aria-label="filterLabel">
      <slot name="filters" />
      <button class="button secondary" :disabled="!filtered" @click="$emit('clear')">{{ t('清除篩選') }}</button>
    </div>
    <slot />
    <footer v-if="page > 1 || hasNext" class="pagination page-controls" :aria-label="paginationLabel">
      <button class="button secondary" :disabled="loading || page === 1" @click="$emit('previous')">{{ t('上一頁') }}</button>
      <span aria-live="polite"><Message text="第 {0}{1} 頁"><span>{{ number(page) }}</span>{{ pageCount ? ' / ' + number(pageCount) : '' }}</Message></span>
      <button class="button secondary" :disabled="loading || !hasNext" @click="$emit('next')">{{ t('下一頁') }}</button>
    </footer>
  </section>
</template>
