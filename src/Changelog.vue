<script setup>
import { t } from './i18n.js'
import { apiReleases } from '../shared/api-changelog.mjs'
</script>

<template>
  <main class="public-main changelog">
    <header class="changelog-heading">
      <div>
        <h1>{{ t('版本紀錄') }}</h1>
        <p>{{ t('API 更新與串接調整，依發布日期排列。') }}</p>
      </div>
    </header>
    <ol class="release-list" :aria-label="t('API 版本，由新到舊')">
      <li v-for="(release, index) in apiReleases" :key="release.version">
        <article class="surface article release-entry" :id="'v' + release.version">
          <header class="release-meta">
            <a :href="'#v' + release.version" class="text-link"><code>v{{ release.version }}</code></a>
            <time :datetime="release.date">{{ release.date }}</time>
            <span v-if="index === 0">{{ t('目前版本') }}</span>
          </header>
          <h2>{{ t(release.title) }}</h2>
          <ul class="release-changes">
            <li v-for="change in release.changes" :key="change">{{ t(change) }}</li>
          </ul>
          <aside v-if="release.migration" class="release-migration">
            <h3>{{ t('串接調整') }}</h3>
            <p>{{ t(release.migration) }}</p>
          </aside>
        </article>
      </li>
    </ol>
  </main>
</template>
